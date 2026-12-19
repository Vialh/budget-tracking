package app.budgetly

import org.junit.Test
import org.junit.Assert.*
import java.time.LocalDate

class DraftTest {
    @Test fun exactCentavos(){
        assertEquals(125050,pesos("1,250.50"))
        assertEquals(1,pesos("0.01"))
        for(value in listOf("0","1.005","-5","10000000.01","12,34","1e2","NaN"))assertNull(pesos(value))
    }
    @Test fun receipt(){
        val item=readDraft("Jollibee\n2026-12-14\nSubtotal PHP 220.00\nVAT PHP 30\nTOTAL PHP 250.00\nChange PHP 750",true)!!
        assertEquals(25000,item.cents)
        assertEquals("Food & Drink",item.category)
        assertEquals(LocalDate.of(2026,12,14),item.date)
    }
    @Test fun screenshot(){
        val item=readDraft("GCash\nPaid to Jollibee\nAmount\nPHP 125.50\nBalance PHP 800\nRef No. 1234567890")!!
        assertEquals(12550,item.cents)
        assertEquals("GCash",item.wallet)
        assertEquals("Jollibee",item.merchant)
        assertFalse(item.income)
    }
    @Test fun pasted(){
        val item=readDraft("GoTyme\nDec 14, 2026\nYou received ₱500 from Kai")!!
        assertTrue(item.income)
        assertEquals("Kai",item.merchant)
        assertEquals(LocalDate.of(2026,12,14),item.date)
    }
    @Test fun uncertain(){
        for(value in listOf("PHP 100\nPHP 200","Payment failed PHP 250","OTP 555555 PHP 100","Ref 1000000","PHP 25.001","Total 100\nTotal 150","Balance PHP 5","Amount USD 100"))assertNull(value,readDraft(value))
    }
}