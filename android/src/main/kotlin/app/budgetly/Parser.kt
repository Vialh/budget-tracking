package app.budgetly

import java.security.MessageDigest
import java.util.Locale

val providers = mapOf(
    "com.globe.gcash.android" to "GCash",
    "ph.com.gotyme" to "GoTyme",
    "ph.seabank.seabank" to "MariBank",
    "com.paymaya" to "Maya"
)
data class Payment(val amount: Int, val type: String, val label: String, val review: Boolean, val id: String)

private val excluded = Regex("""\b(otp|pin|mpin|passcode|password|verification|authenticate|authentication|code|one.time|log.?in|security|promo|win|offer|cashback|reminder|request|requested|pending|failed|unsuccessful|declined|cancelled|canceled|reversed|refund|refunded|attempt|not|never|scheduled|insufficient|expired|will|could|may|please)\b""")
private val money = Regex("""(?:₱|\bphp|\bp)\s*((?:[1-9]\d{0,2}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)(?!\d|[.,]\d)""")
private val debit = Regex("""\b(you (?:have )?(?:successfully )?paid|you (?:have )?spent|payment (?:successful|completed)|purchase (?:successful|completed)|you (?:have )?made a purchase|you (?:have )?made a payment)\b""")
private val credit = Regex("""\b(?:you (?:have )?(?:just )?(?:successfully )?received|money received|payment received|was credited|has been credited)\b""")
private val transfer = Regex("""\b(sent|transferred|transfer|cash.in|cash.out|instapay|pesonet|withdrawal|debited|credited|deposit|funds)\b""")
private val reference = Regex("""\bref(?:erence)?(?:[ .]*(?:no|number|id))?[. :#-]+([a-z0-9-]{8,48})\b""")

fun parsePayment(wallet: String, text: String, at: Long): Payment? {
    if (text.length !in 5..1200) return null
    val line = text.lowercase(Locale.ROOT).replace(Regex("""\s+"""), " ").trim()
    if (excluded.containsMatchIn(line)) return null
    val amounts = money.findAll(line).toList()
    val first = amounts.firstOrNull() ?: return null
    if (line.substring(0, first.range.first).contains("balance")) return null
    val cents = first.groupValues[1].replace(",", "").toBigDecimalOrNull()?.movePointRight(2)
        ?.takeIf { it.signum() > 0 && it <= 1000000000.toBigDecimal() }?.toInt() ?: return null
    val incoming = credit.containsMatchIn(line)
    val outgoing = debit.containsMatchIn(line)
    val possibleTransfer = transfer.containsMatchIn(line)
    if ((!incoming && !outgoing && !possibleTransfer) || (incoming && outgoing)) return null
    val type = if (incoming || line.contains("deposit")) "income" else "expense"
    val label = when {
        type == "income" -> "Money received"
        Regex("""jollibee|mcdo|starbucks|foodpanda|grabfood|restaurant|cafe""").containsMatchIn(line) -> "Food"
        Regex("""angkas|joyride|move it|grabcar|mrt|lrt""").containsMatchIn(line) -> "Transport"
        Regex("""shopee|lazada|zalora""").containsMatchIn(line) -> "Shopping"
        else -> "Payment"
    }
    val bucket = at / 120000
    val key = reference.find(line)?.groupValues?.get(1) ?: "$line:$bucket"
    val id = MessageDigest.getInstance("SHA-256").digest("$wallet:$key".toByteArray())
        .joinToString("") { "%02x".format(it) }
    val review = possibleTransfer || (incoming && line.contains("from")) || amounts.size != 1 || line.contains("fee")
    return Payment(cents, type, label, review, id)
}