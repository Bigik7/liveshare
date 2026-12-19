package dev.liveshare.sharer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SessionLinksTest {
    @Test
    fun buildsTheSameUrlsTheWebsiteCopies() {
        val token = "a".repeat(22)
        val stop = "b".repeat(22)
        val links = sessionLinks("http://192.168.1.20:43123/", "abcd2345", token, stop)
        assertEquals("http://192.168.1.20:43123/s/abcd2345?t=$token", links.share)
        assertEquals("http://192.168.1.20:43123/v/abcd2345", links.watch)
        assertEquals("http://192.168.1.20:43123/x/abcd2345?t=$stop", links.stop)
    }

    @Test
    fun normalizesAServerAddress() {
        assertEquals("http://192.168.1.20:43123", normalizeServer("http://192.168.1.20:43123/"))
        assertEquals("https://live.example.com", normalizeServer("https://live.example.com"))
        assertNull(normalizeServer("192.168.1.20:43123"))
        assertNull(normalizeServer(""))
    }
}
