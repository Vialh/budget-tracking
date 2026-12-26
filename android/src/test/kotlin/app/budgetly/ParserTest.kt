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
        assertTrue(parse("You paid PHP 220.00 and PHP 15.00 fee")!!.review)
    }
    @Test fun duplicate() {
        val text="You paid PHP 300 Ref No. 123456789"
        assertEquals(parse(text)!!.id,parse(text,999999)!!.id)
        assertNotEquals(parse(text)!!.id,parse(text+"8")!!.id)
    }
    @Test fun balanceIsNotAnAmount() {
        val p=parse("You paid PHP 220.00 to SM. Your new balance is ₱750.00.")!!
        assertEquals(22000,p.amount)
        assertFalse(p.review)
        assertNull(parse("Your available balance is ₱750.00"))
    }
    @Test fun safetyTipsDoNotHidePayments() {
        for (tail in listOf("Never share your MPIN or OTP with anyone.","If this was not you, contact us.","Do not share your PIN.","You will earn points."))
            assertFalse(tail,parse("You paid ₱250.00 to Jollibee. $tail")!!.review)
    }
    @Test fun commonWording() {
        for (line in listOf("Payment of ₱250.00 to Jollibee was successful.","Your payment of ₱250.00 to Jollibee has been completed.","₱250.00 was paid to Jollibee.","You've paid ₱250.00 to Jollibee")) {
            val p=parse(line)!!
            assertEquals(line,25000,p.amount)
            assertEquals(line,"expense",p.type)
            assertFalse(line,p.review)
        }
    }
    @Test fun uncertainGoesToReview() {
        for (line in listOf("Purchase of PHP 250.00 at SM Store using your card.","Payment successful. ₱250.00 to Jollibee","You paid ₱250.00 and got cashback"))
            assertTrue(line,parse(line)!!.review)
    }
    @Test fun moneyIn() {
        for (line in listOf("Juan sent you ₱500.00","Cash in of ₱500.00 successful","You received a refund of ₱500.00")) {
            val p=parse(line)!!
            assertEquals(line,"income",p.type)
            assertTrue(line,p.review)
        }
    }
    @Test fun explainsSkippedAlerts() {
        fun why(line:String)=readAlert("GCash",line,10L).skipped
        assertEquals("security message",why("Your OTP is 123456 for your ₱250 payment"))
        assertEquals("failed or pending",why("Your payment of ₱250 was not successful"))
        assertEquals("failed or pending",why("Payment of ₱250 to SM. Transaction failed."))
        assertEquals("bill or payment request",why("Your payment of ₱250 is due tomorrow"))
        assertEquals("bill or payment request",why("You received a payment request of ₱250"))
        assertEquals("not a payment message",why("Get ₱50 off your next order"))
        assertEquals("promotion",why("Get ₱50 off your next purchase!"))
        assertEquals("no peso amount",why("Welcome to your wallet"))
    }
}
