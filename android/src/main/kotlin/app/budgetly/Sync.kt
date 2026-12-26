package app.budgetly

import android.app.Notification
import android.app.job.*
import android.content.ComponentName
import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.util.Base64
import org.json.JSONObject
import java.net.URL
import java.security.KeyStore
import java.util.concurrent.Executors
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.net.ssl.HttpsURLConnection

const val SITE = "https://budget-tracking-blond.vercel.app"
val worker = Executors.newSingleThreadExecutor()
private const val alias = "BudgetlyPhone"

private fun key(): SecretKey {
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (store.getKey(alias, null) as? SecretKey)?.let { return it }
    val spec = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes("GCM").setEncryptionPaddings("NoPadding").build()
    return KeyGenerator.getInstance("AES", "AndroidKeyStore").apply { init(spec) }.generateKey()
}

// One private encrypted document. Never store notification bodies or bank credentials.
@Synchronized
fun Context.state(change: ((JSONObject) -> Unit)? = null): JSONObject {
    val prefs = getSharedPreferences("phone", Context.MODE_PRIVATE)
    val encoded = prefs.getString("data", null)
    val obj = if (encoded == null) JSONObject() else {
        val data = Base64.decode(encoded, Base64.NO_WRAP)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, data, 0, 12))
        JSONObject(String(cipher.doFinal(data, 12, data.size - 12), Charsets.UTF_8))
    }
    if (change != null) {
        change(obj)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val bytes = cipher.iv + cipher.doFinal(obj.toString().toByteArray())
        check(prefs.edit().putString("data", Base64.encodeToString(bytes, Base64.NO_WRAP)).commit())
    }
    return obj
}

fun post(auth: String, body: JSONObject): Pair<Int,JSONObject> {
    val conn = URL("$SITE/api/mobile").openConnection() as HttpsURLConnection
    try {
        conn.instanceFollowRedirects = false
        conn.connectTimeout = 10000
        conn.readTimeout = 15000
        conn.requestMethod = "POST"
        conn.doOutput = true
        conn.setRequestProperty("Content-Type","application/json")
        conn.setRequestProperty("Authorization",auth)
        conn.outputStream.use { it.write(body.toString().toByteArray()) }
        val status = conn.responseCode
        return status to if (status == 200) JSONObject(conn.inputStream.bufferedReader().use { it.readText() }) else JSONObject()
    } finally { conn.disconnect() }
}

fun Context.scheduleSync() {
    val scheduler = getSystemService(JobScheduler::class.java)
    scheduler.schedule(JobInfo.Builder(101, ComponentName(this, Upload::class.java))
        .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
        .setBackoffCriteria(30000,JobInfo.BACKOFF_POLICY_EXPONENTIAL).build())
}

fun JSONObject.items(prefix: String) = keys().asSequence().filter { it.startsWith(prefix) }.toList()

class WalletListener : NotificationListenerService() {
    override fun onListenerConnected() { scheduleSync() }
    override fun onNotificationPosted(sbn: StatusBarNotification) {
        val wallet = providers[sbn.packageName] ?: return
        val n = sbn.notification
        if (n.flags and (Notification.FLAG_GROUP_SUMMARY or Notification.FLAG_ONGOING_EVENT) != 0) return
        val prefs = state()
        if (!prefs.optBoolean(wallet) || !prefs.has("token") || prefs.optBoolean("expired")) return
        val title = n.extras.getCharSequence(Notification.EXTRA_TITLE) ?: ""
        val body = n.extras.getCharSequence(Notification.EXTRA_BIG_TEXT) ?: n.extras.getCharSequence(Notification.EXTRA_TEXT) ?: ""
        val at = sbn.postTime
        val reading = readAlert(wallet, "$title $body", at)
        val payment = reading.payment
        if (payment == null) {
            state { s ->
                if (s.optString("token") == prefs.optString("token"))
                    s.put("last", JSONObject().put("wallet", wallet).put("at", at).put("result", "Skipped: " + reading.skipped))
            }
            return
        }
        val id = payment.id
        var send = false
        state { s ->
            if (s.optString("token") != prefs.optString("token") || !s.optBoolean(wallet)) return@state
            s.items("seen:").filter { s.optLong(it) < at - 31L*86400000 }.forEach { s.remove(it) }
            if (s.has("seen:$id") || s.has("send:$id") || s.has("review:$id")) return@state
            s.put("last", JSONObject().put("wallet", wallet).put("at", at).put("result",
                if (!payment.review && s.optBoolean(payment.type)) "Payment found" else "Needs your review below"))
            if (s.items("send:").size + s.items("review:").size >= 200) {
                s.put("status","Queue full. Check your wallet for missed payments.")
                return@state
            }
            val item = JSONObject().put("wallet",wallet).put("amount",payment.amount)
                .put("at",at).put("id",id).put("type",payment.type).put("label",payment.label)
            send = !payment.review && s.optBoolean(payment.type)
            s.put("seen:$id",at).put(if (send) "send:$id" else "review:$id", item)
        }
        if (send) scheduleSync()
    }
}

class Upload : JobService() {
    @Volatile private var active: JobParameters? = null
    override fun onStartJob(params: JobParameters): Boolean {
        active = params
        worker.execute {
            val retry = runCatching { upload(params) }.getOrDefault(true)
            if (active === params) jobFinished(params,retry)
        }
        return true
    }
    override fun onStopJob(params: JobParameters): Boolean {
        if (active === params) active = null
        return true
    }
    private fun upload(params: JobParameters): Boolean {
        while (active === params) {
            val s = state()
            if (s.optBoolean("expired") || !s.has("token")) return false
            val k = s.items("send:").firstOrNull { s.getJSONObject(it).has("entry") || s.optBoolean(s.getJSONObject(it).getString("wallet")) } ?: return false
            val item = s.getJSONObject(k)
            val token = s.getString("token")
            val (status,result) = post("Bearer $token",item)
            if (status !in listOf(200,401,400,403,409,422)) return true
            state { latest ->
                if (latest.optString("token") != token) return@state
                when (status) {
                    200 -> {
                        val message = if(result.optBoolean("pending")) "Pending review on website" else if (result.getInt("inserted")==1) "Recorded" else "Already recorded"
                        latest.remove(k)
                        latest.put("status",message + " · " + summary(item))
                    }
                    409 -> {
                        latest.remove(k)
                        latest.put("duplicate:"+item.getString("id"),item)
                        latest.put("status","Possible duplicate. Review below before saving.")
                    }
                    401 -> latest.put("expired",true).put("status","Connection expired. Disconnect and pair again.")
                    else -> {
                        latest.remove(k)
                        latest.put("review:" + item.getString("id"),item)
                        latest.put("status",if(status==422)"Not recorded. Check available funds and date." else "Entry rejected. Check the linked account.")
                    }
                }
            }
            if (status == 401) return false
        }
        return true
    }
}

fun summary(item: JSONObject): String = item.getString("wallet") + " · " + item.getString("type") +
    " · ₱" + item.getInt("amount").toBigDecimal().movePointLeft(2).toPlainString()
