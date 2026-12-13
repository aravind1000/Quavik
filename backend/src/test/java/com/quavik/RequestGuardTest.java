package com.quavik;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import jakarta.servlet.FilterChain;
import jakarta.servlet.http.HttpServletRequestWrapper;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class RequestGuardTest {
  @Test
  void unknownLengthStreamingBodyCannotBypassSizeLimit() throws Exception {
    var request = new MockHttpServletRequest("POST", "/api/auth/register");
    request.setContent(new byte[524289]);
    var unknownLength =
        new HttpServletRequestWrapper(request) {
          @Override
          public long getContentLengthLong() {
            return -1;
          }

          @Override
          public int getContentLength() {
            return -1;
          }
        };
    var response = new MockHttpServletResponse();
    var chain = mock(FilterChain.class);
    new RequestGuard().doFilter(unknownLength, response, chain);
    assertEquals(413, response.getStatus());
    verifyNoInteractions(chain);
  }
}
