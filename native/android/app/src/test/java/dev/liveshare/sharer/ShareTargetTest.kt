package dev.liveshare.sharer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ShareTargetTest {
    @Test
    fun readsTheShareLink() {
        val token = "a".repeat(22)
        val target = parseShareLink("https://demo.trycloudflare.com/s/abcd2345?t=$token")
        assertEquals("https://demo.trycloudflare.com", target?.origin)
        assertEquals("abcd2345", target?.id)
        assertEquals(token, target?.token)
    }

    @Test
    fun rejectsAWatchLink() {
        assertNull(parseShareLink("https://demo.trycloudflare.com/v/abcd2345"))
    }
}
