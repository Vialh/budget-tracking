package app.budgetly

import android.app.Activity
import android.app.AlertDialog
import android.app.NotificationManager
import android.content.ComponentName
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.text.InputType
import android.view.View
import android.view.WindowManager
import android.widget.*
import org.json.JSONObject
import java.text.DateFormat
import java.util.Date

class MainActivity : Activity() {
    private lateinit var page: LinearLayout
    private val purple = Color.rgb(78,67,211)
    private val ink = Color.rgb(27,27,49)
    private val muted = Color.rgb(84,85,108)
    private var busy = false
    private var notice = ""
    private fun dp(n:Int) = (n * resources.displayMetrics.density).toInt()
    private fun LinearLayout.add(v:View, gap:Int=10) {
        addView(v,LinearLayout.LayoutParams(-1,-2).apply { topMargin=dp(gap) })
    }
    private fun LinearLayout.copy(value:String, size:Int=15, color:Int=muted, bold:Boolean=false) {
        add(TextView(this@MainActivity).apply {
            text=value
            setTextColor(color)
            textSize=size.toFloat()
            setLineSpacing(0f,1.12f)
            if (bold) typeface=Typeface.DEFAULT_BOLD
        },5)
    }
    private fun shape(tint:Int) = GradientDrawable().apply { setColor(tint); cornerRadius=dp(18).toFloat() }
    private fun LinearLayout.action(value:String, primary:Boolean=false, click:()->Unit) {
        add(Button(this@MainActivity).apply {
            isAllCaps=false
            text=value
            setTextColor(if(primary) Color.WHITE else purple)
            background=shape(if(primary) purple else Color.rgb(239,238,255))
            setOnClickListener { if (!busy) click() }
        })
    }
    private fun card(title:String, block:LinearLayout.()->Unit) {
        page.add(LinearLayout(this).apply {
            orientation=LinearLayout.VERTICAL
            background=shape(Color.WHITE)
            setPadding(dp(18),dp(12),dp(18),dp(18))
            copy(title,19,ink,true)
            block()
        },16)
    }
    private fun LinearLayout.toggle(name:String, k:String, s:JSONObject) {
        add(Switch(this@MainActivity).apply {
            text=name
            textSize=16f
            setTextColor(ink)
            minHeight=dp(44)
            isChecked=s.optBoolean(k)
            setOnCheckedChangeListener { _,on -> state { it.put(k,on) }; if(on) scheduleSync() }
        },4)
    }
    private fun site(path:String) = startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(SITE+path)))
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        page=LinearLayout(this).apply {
            orientation=LinearLayout.VERTICAL
            setPadding(dp(18),dp(16),dp(18),dp(32))
        }
        setContentView(ScrollView(this).apply {
            setBackgroundColor(Color.rgb(245,245,251))
            setOnApplyWindowInsetsListener { v,i ->
                v.setPadding(0,i.systemWindowInsetTop,0,i.systemWindowInsetBottom); i
            }
            addView(page)
        })
    }
    override fun onResume() {
        super.onResume()
        draw()
        if(state().has("token")) scheduleSync()
        getSharedPreferences("phone",MODE_PRIVATE).registerOnSharedPreferenceChangeListener(listener)
    }
    private val listener = android.content.SharedPreferences.OnSharedPreferenceChangeListener { _,_ -> page.post { draw() } }
    override fun onPause() {
        getSharedPreferences("phone",MODE_PRIVATE).unregisterOnSharedPreferenceChangeListener(listener)
        super.onPause()
    }

    private fun connect(code:String?) {
        val auth=if(code!=null) "Pair $code" else "Bearer " + state().getString("token")
        busy=true
        notice="Connecting…"
        draw()
        worker.execute {
            val message=runCatching {
                val (status,data)=post(auth,JSONObject().put("check",true))
                when {
                    status==429 -> "Too many attempts. Try again in a minute."
                    status!=200 -> "Could not connect ($status). Check your pairing code and account."
                    code==null -> "Connected to Budgetly. No transaction was created."
                    else -> {
                        val wallets=data.getJSONArray("wallets")
                        val token=data.getString("token")
                        state { it.put("token",token).put("wallets",wallets).put("expense",true) }
                        "Paired. Turn on your wallets below and grant notification access."
                    }
                }
            }.getOrDefault("Check your internet connection and try again.")
            runOnUiThread { busy=false; notice=message; if(!isDestroyed) draw() }
        }
    }

    private fun draw() {
        page.removeAllViews()
        val s=state()
        val paired=s.has("token")
        val granted=getSystemService(NotificationManager::class.java)
            .isNotificationListenerAccessGranted(ComponentName(this, WalletListener::class.java))
        page.copy("BUDGETLY   /   ANDROID",13,purple,true)
        page.copy(if(paired) "Wallet activity" else "Link your phone",29,ink,true)
        if(notice.isNotBlank()) page.copy(notice,15,purple,true)
        if(paired) {
            card("Sync • "+s.items("send:").size+" queued") {
                copy(s.optString("status","Waiting for a supported payment alert."))
                val last=s.optJSONObject("last")
                copy(if(last==null) "No wallet alerts seen yet." else "Last alert: "+last.getString("wallet")+" · "+
                    DateFormat.getDateTimeInstance(DateFormat.SHORT,DateFormat.SHORT).format(Date(last.getLong("at")))+" · "+last.getString("result"))
                if(!granted) copy("Automatic tracking is off. Allow notification access below.",15,purple,true)
                else if(providers.values.none { s.optBoolean(it) }) copy("Automatic tracking is off. Turn on a wallet below.",15,purple,true)
                val waiting=s.items("review:").size
                if(waiting>0) copy("$waiting waiting for your review below.",15,purple,true)
                action("Check connection") { scheduleSync(); connect(null) }
            }
        }
        card(if(paired)"Add transaction" else "Try without saving") {
            for(row in listOf(listOf("manual" to "Quick Add","screenshot" to "Screenshot"),
                               listOf("receipt" to "Scan receipt","paste" to "Paste text"))) {
                val line=LinearLayout(this@MainActivity)
                for((mode,title) in row){
                    line.action(title, mode=="manual") {
                        startActivity(Intent(this@MainActivity,EntryActivity::class.java).putExtra("mode",mode))
                    }
                    line.getChildAt(line.childCount-1).layoutParams=LinearLayout.LayoutParams(0,dp(54),1f).apply{setMargins(dp(3),0,dp(3),0)}
                }
                add(line)
            }
            copy(if(paired)"Choose any paired wallet, even when automatic tracking is off." else "Preview only. Pair your account to save transactions.")
        }
        if(!paired) {
            card("Use your Budgetly account") {
                copy("In Profile → Android tracking, choose your peso accounts and generate a one-time pairing code.")
                action("Open Budgetly profile") { site("/profile") }
                val field=EditText(this@MainActivity).apply {
                    hint="16-character pairing code"
                    inputType=InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
                    isSingleLine=true
                    isEnabled= !busy
                }
                add(field)
                action("Pair phone",true) {
                    val code=field.text.toString().uppercase().filterNot { it.isWhitespace() || it=='-' }
                    if (Regex("[A-F0-9]{16}").matches(code)) connect(code) else field.error="Enter all 16 characters"
                }
            }
        } else {
            for(k in s.items("duplicate:")){
                val item=s.getJSONObject(k)
                val details=item.getJSONObject("entry")
                card("Possible duplicate"){
                    copy(summary(item),17,ink,true)
                    copy(details.getString("date")+" · "+details.getString("merchant"))
                    copy("This wallet already has the same amount on that date. Save only if it was a separate payment.")
                    action("Skip this copy",true){ state { it.remove(k) } }
                    action("Save as separate transaction"){
                        state { current ->
                            if(current.has(k)){
                                details.put("allowDuplicate",true)
                                current.remove(k)
                                current.put("send:"+item.getString("id"), item)
                            }
                        }
                        scheduleSync()
                    }
                }
            }
            card(if(granted) "Notification access on" else "Allow notification access") {
                copy("Android grants broad access. Budgetly reads alerts only from wallets you enable. It sends the amount, time, wallet, direction, category and a duplicate-check fingerprint to Budgetly. Notification text stays on this phone.")
                for(wallet in providers.values) if(s.getJSONArray("wallets").let { list -> (0 until list.length()).any { list.getString(it)==wallet } }) toggle(wallet,wallet,s)
                if(!granted) copy("If Android says this is a restricted setting, open App info, tap the menu at the top right and choose Allow restricted settings. Then come back and try again.")
                if(!granted) action("Open App info") {
                    startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.fromParts("package",packageName,null)))
                }
                action(if(granted) "Manage access" else "Open notification settings",!granted) {
                    startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
                }
            }
            card("Record automatically") {
                toggle("Expenses","expense",s)
                toggle("Income","income",s)
                copy("Switch off to review first. Possible transfers and unclear alerts need review. Paused wallets keep queued entries until re-enabled.")
            }
            page.action("View activity on website") { site("/transactions") }
            for (k in s.items("review:")) {
                val item=s.getJSONObject(k)
                card("Review • "+item.getString("label")) {
                    copy(summary(item),17,ink,true)
                    copy(DateFormat.getDateTimeInstance().format(Date(item.getLong("at"))))
                    if(item.has("entry"))copy(item.getJSONObject("entry").getString("date")+" · "+item.getJSONObject("entry").getString("merchant")+" • Check your funds and wallet before retrying.")
                    else copy("Moving money between your accounts? Skip this alert and record one transfer in Budgetly.")
                    action("Record as "+item.getString("type"),true) {
                        state { if(it.has(k)) { it.remove(k); it.put("send:"+item.getString("id"),item) } }
                        scheduleSync()
                    }
                    action("Skip") { state { it.remove(k) } }
                }
            }
        }
        card("Try a sample alert") {
            copy("You have successfully paid ₱250.00 to Jollibee.")
            action("Preview without saving") {
                val payment=parsePayment("GCash","You have successfully paid ₱250.00 to Jollibee.",System.currentTimeMillis())!!
                AlertDialog.Builder(this@MainActivity).setTitle("Preview only")
                    .setMessage("GCash · "+payment.type+" · ₱"+payment.amount.toBigDecimal().movePointLeft(2)+"\n"+payment.label+"\nNo balance change.")
                    .setPositiveButton("Done",null).show()
            }
        }
        if(paired) page.action("Forget this phone") {
            AlertDialog.Builder(this).setTitle("Clear this phone?")
                .setMessage("Deletes unsynced items and the local key. Also disconnect in Budgetly Profile to revoke access on the server.")
                .setPositiveButton("Clear") { _,_ ->
                    notice=""
                    state { s2 -> s2.items("").forEach { s2.remove(it) } }
                }.setNegativeButton("Cancel",null).show()
        }
    }
}