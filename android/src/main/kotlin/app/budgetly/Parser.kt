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

// Why an alert was skipped. Shown on the phone, never the alert text itself.
data class Reading(val payment: Payment?, val skipped: String = "")

// Safety tips such as "Never share your MPIN" follow many real payment alerts.
private val tip = Regex("""\b(?:never|do not|don't|avoid|beware|if (?:this|you))\b""")
private val secret = Regex("""\b(?:otp|m?pin|passcode|password|one.time|verification|verify|authenticat\w*|log.?in|security code|code is)\b""")
private val failed = Regex("""\b(?:failed|unsuccessful|declined|cancell?ed|reversed|pending|processing|insufficient|expired|attempt\w*|(?:not|unable to|could not|cannot) (?:be |been |yet )?(?:successful|complete\w*|process\w*|pay|paid|charged|go through))\b""")
private val notYet = Regex("""\b(?:requests?|requested|requesting|due|overdue|upcoming|scheduled|reminder|please|will be|to pay)\b""")
private val promo = Regex("""\b(?:promo|win|won|offer|cashback|voucher|discount|reward|points|refund\w*|will|could|may|fee)\b""")
private val balance = Regex("""\b(?:(?:your|new|available|remaining|current|wallet|account)\s+)*(?:balance|bal)\b[^₱0-9.]{0,16}(?:₱|\bphp|\bp)\s*\d[\d,]*(?:\.\d{1,2})?""")
private val money = Regex("""(?:₱|\bphp|\bp)\s*((?:[1-9]\d{0,2}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)(?!\d|[.,]\d)""")
private val debit = Regex("""\byou(?:'ve| have)? (?:just )?(?:successfully )?(?:paid|spent|purchased|made an? (?:purchase|payment))\b|\b(?:payment|purchase)\b.{0,120}?\b(?:successful|completed|approved|confirmed)\b|\bsuccessful (?:payment|purchase)\b|\b(?:was|were|has been|have been) (?:successfully )?(?:paid|charged|deducted)\b""")
private val credit = Regex("""\b(?:you(?:'ve| have)? (?:just )?(?:successfully )?received|money received|payment received|(?:was|has been) credited|(?:sent|paid)(?: to)? you|refund(?:ed)?|deposit|cash.?in)\b""")
private val transfer = Regex("""\b(?:sent|transferred|transfer|cash.?in|cash.?out|instapay|pesonet|withdrawal|withdrew|withdrawn|debited|credited|deposit|funds)\b""")
private val mention = Regex("""\b(?:payment|purchase)\b""")
private val advert = Regex("""\b(?:off|enjoy|next|get|free|up to)\b""")
private val reference = Regex("""\bref(?:erence)?(?:[ .]*(?:no|number|id))?[. :#-]+([a-z0-9-]{8,48})\b""")
private val sentence = Regex("""[.!?;]\s+""")

fun parsePayment(wallet: String, text: String, at: Long): Payment? = readAlert(wallet, text, at).payment

// Record only clear payments. Anything that looks like money moving but is
// uncertain goes to review, so a payment is not lost without the user seeing it.
fun readAlert(wallet: String, text: String, at: Long): Reading {
    if (text.length !in 5..1200) return Reading(null, "message too short or long")
    val line = text.lowercase(Locale.ROOT).replace('’', '\'').replace(Regex("""\s+"""), " ").trim()
    val parts = balance.replace(line, " ").split(sentence).filter { money.containsMatchIn(it) || !tip.containsMatchIn(it) }
    val rest = parts.joinToString(". ")
    if (secret.containsMatchIn(rest)) return Reading(null, "security message")
    if (failed.containsMatchIn(rest)) return Reading(null, "failed or pending")
    fun moves(part: String) = listOf(debit, credit, transfer, mention).any { it.containsMatchIn(part) }
    val single = parts.firstOrNull { money.containsMatchIn(it) && moves(it) }
    val core = single ?: rest
    val amounts = money.findAll(core).toList()
    val first = amounts.firstOrNull() ?: return Reading(null, "no peso amount")
    if (!moves(core)) return Reading(null, "not a payment message")
    val named = listOf(debit, credit, transfer).any { it.containsMatchIn(core) }
    if (!named && (advert.containsMatchIn(core) || promo.containsMatchIn(core))) return Reading(null, "promotion")
    if (notYet.containsMatchIn(core)) return Reading(null, "bill or payment request")
    val cents = first.groupValues[1].replace(",", "").toBigDecimalOrNull()?.movePointRight(2)
        ?.takeIf { it.signum() > 0 && it <= 1000000000.toBigDecimal() }?.toInt()
        ?: return Reading(null, "amount out of range")
    val incoming = credit.find(core)
    val outgoing = debit.find(core)
    val type = if (incoming != null && (outgoing == null || incoming.range.first <= outgoing.range.first)) "income" else "expense"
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
    val review = single == null || amounts.size != 1 || (incoming == null) == (outgoing == null) ||
        transfer.containsMatchIn(core) || promo.containsMatchIn(core) ||
        (incoming != null && core.contains("from"))
    return Reading(Payment(cents, type, label, review, id))
}
