package app.budgetly

import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

data class Draft(val cents:Int, val income:Boolean, val merchant:String, val category:String,
                 val wallet:String?, val date:LocalDate?)

fun pesos(input:String):Int? {
    val value = input.trim()
    if (!Regex("""(?:\d{1,8}|\d{1,2}(?:,\d{3}){1,2})(?:\.\d{1,2})?""").matches(value)) return null
    return value.replace(",","").toBigDecimal().movePointRight(2)
        .takeIf { it.signum()>0 && it<=1000000000.toBigDecimal() }?.toInt()
}

private val ignoreLine = Regex("""(?i)\b(sub\s*total|tax|vat|discount|change|balance|cash tendered|fee|reference|ref|points)\b""")
private val labelLine = Regex("""(?i)\b(grand total|total amount(?: paid)?|total paid|total due|total|amount paid|amount sent|amount received|amount due|amount|you paid|you received|you sent|payment of)\b""")
private val markedAmount = Regex("""(?i)(?:₱|\bPHP|\bP)\s*(\d[\d,]*(?:\.\d+)?)(?!\d|[.,]\d)""")
private val plainAmount = Regex("""^(\d[\d,]*(?:\.\d+)?)(?:\s|$)""")
private val secretOrFailure = Regex("""(?i)\b(otp|password|mpin|pin|verification code|passcode|declined|reversed|failed|pending|cancelled|canceled|unsuccessful|USD|EUR)\b|[$€£]""")

private fun scanDate(text:String):LocalDate? {
    val iso=Regex("""\b20\d{2}-\d\d-\d\d\b""").find(text)?.value
    if (iso!=null) return runCatching { LocalDate.parse(iso) }.getOrNull()
    val date=Regex("""(?i)\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{1,2}),?\s+(20\d\d)\b""").find(text)?.groupValues ?: return null
    val month=date[1].lowercase(Locale.US).replaceFirstChar { it.uppercase() }
    val day=date[2]
    val year=date[3]
    return runCatching { LocalDate.parse("$month $day $year",DateTimeFormatter.ofPattern("MMM d uuuu",Locale.US)
        .withResolverStyle(java.time.format.ResolverStyle.STRICT)) }.getOrNull()
}

fun readDraft(raw:String,receipt:Boolean=false):Draft? {
    val lines=raw.take(12000).lines().map { it.trim().take(220) }.filter { it.isNotEmpty() }
    val text=lines.joinToString("\n")
    if (secretOrFailure.containsMatchIn(text)) return null
    val candidates=mutableListOf<Pair<Int,Int>>()
    lines.forEachIndexed { i,line ->
        if(ignoreLine.containsMatchIn(line)) return@forEachIndexed
        val label=labelLine.find(line)
        val part=if(label==null) line else line.substring(label.range.last+1).trimStart(' ',':','=','-')
            .ifEmpty { lines.getOrNull(i+1).orEmpty() }
        val amount=markedAmount.find(part) ?: (if(label!=null) plainAmount.find(part) else null) ?: return@forEachIndexed
        val rank=if(label==null) 1 else if(label.value.equals("amount",true)) 2 else 3
        pesos(amount.groupValues[1])?.let { candidates.add(rank to it) }
    }
    val best=candidates.maxOfOrNull { it.first } ?: return null
    val amount=candidates.filter { it.first==best }.map { it.second }.distinct().singleOrNull() ?: return null
    val income=!receipt&&Regex("""(?i)\b(received|credited|cash in)\b""").containsMatchIn(text)
    val merchant=(Regex("""(?im)^(?:paid to|sent to|merchant|recipient|received from|to)[ :]+(.+)$""")
        .find(text)?.groupValues?.get(1) ?: Regex("""(?i)\b(?:to|from) +([^\n]+)""").find(text)?.groupValues?.get(1)
        ?: if(receipt)lines.first() else "").take(80).trim()
        .takeUnless { Regex("""(?i)\d{5}|@|total|amount|reference|receipt|payment successful""").containsMatchIn(it) }.orEmpty()
    val category=when {
        income -> "Other income"
        Regex("jollibee|mcdo|cafe|starbucks|restaurant|foodpanda|grabfood",RegexOption.IGNORE_CASE).containsMatchIn(merchant) -> "Food & Drink"
        Regex("shopee|lazada",RegexOption.IGNORE_CASE).containsMatchIn(merchant) -> "Shopping"
        Regex("grabcar|angkas|joyride",RegexOption.IGNORE_CASE).containsMatchIn(merchant) -> "Transportation"
        else -> "Other"
    }
    return Draft(amount,income,merchant,category,providers.values.firstOrNull { text.contains(it,true) },scanDate(text))
}