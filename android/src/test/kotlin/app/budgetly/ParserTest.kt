package app.budgetly
import org.junit.Test
import org.junit.Assert.*

class ParserTest {
    private fun parse(line:String, time:Long=10L)=parsePayment("GCash",line,time)
    @Test fun payment() {
        val p=parse("You have successfully paid ₱1,250.05 to Jollibee.")!!
        assertEquals(125005,p.amount)
        assertEquals("Food",p.label)
        assertFalse(p.review)
        assertEquals("expense",p.type)
        assertEquals(64,p.id.length)
    }
    @Test fun incoming() {
        assertEquals("income",parse("You received PHP 500.00")!!.type)
        assertTrue(parse("You received PHP 500 from a friend")!!.review)
    }
    @Test fun excludes() {
        for (line in listOf("OTP 123456. Payment successful ₱250","You paid ₱42.999","Payment failed ₱10","You paid ₱0","You paid ₱10 pending","Balance ₱200","Your verification code for payment successful ₱500","You paid USD 18","You paid ₱11,111,111.00")) assertNull(line,parse(line))
    }
    @Test fun review() {
        assertTrue(parse("You sent P200 to someone")!!.review)
        assertTrue(parse("You paid PHP 220.00. Balance ₱750")!!.review)
    }
    @Test fun duplicate() {
        val text="You paid PHP 300 Ref No. 123456789"
        assertEquals(parse(text)!!.id,parse(text,999999)!!.id)
        assertNotEquals(parse(text)!!.id,parse(text+"8")!!.id)
    }
}