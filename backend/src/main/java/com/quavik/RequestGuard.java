package com.quavik;

import jakarta.servlet.*;
import jakarta.servlet.http.*;
import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import org.slf4j.*;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

@Component
@Order(-200)
public class RequestGuard extends OncePerRequestFilter {
  private static final Logger LOG = LoggerFactory.getLogger(RequestGuard.class);

  private record Window(long start, AtomicInteger count) {}

  private final ConcurrentHashMap<String, Window> limits = new ConcurrentHashMap<>();

  @Override
  protected void doFilterInternal(
      HttpServletRequest req, HttpServletResponse res, FilterChain chain)
      throws ServletException, IOException {
    String correlation = java.util.UUID.randomUUID().toString();
    res.setHeader("X-Correlation-ID", correlation);
    res.setHeader("Cache-Control", "no-store");
    boolean resumeUpload = req.getMethod().equals("POST")
        && req.getRequestURI().equals("/api/interview-studio/resumes")
        && req.getContentType() != null
        && req.getContentType().toLowerCase(java.util.Locale.ROOT).startsWith("multipart/form-data;");
    long requestLimit = resumeUpload ? 3145728 : 524288;
    if (req.getContentLengthLong() > requestLimit) {
      reject(res, 413, "Request exceeds 512 KiB");
      return;
    }
    long now = System.currentTimeMillis();
    if (limits.size() > 10000) {
      limits.entrySet().removeIf(e -> now - e.getValue().start > 60000);
      if (limits.size() > 10000) {
        reject(res, 429, "Server request limit reached. Try again shortly.");
        return;
      }
    }
    boolean auth = req.getRequestURI().startsWith("/api/auth/") && !req.getMethod().equals("GET");
    String key = req.getRemoteAddr() + (auth ? ":auth" : ":api");
    Window w =
        limits.compute(
            key,
            (k, old) ->
                old == null || now - old.start > 60000
                    ? new Window(now, new AtomicInteger())
                    : old);
    if (w.count.incrementAndGet() > (auth ? 25 : 600)) {
      res.setHeader("Retry-After", "60");
      reject(res, 429, "Too many requests. Try again in a minute.");
      return;
    }
    HttpServletRequest bounded = req;
    // Servlet's bounded multipart parser must see the original stream.
    if (!resumeUpload && java.util.Set.of("POST", "PUT", "PATCH", "DELETE").contains(req.getMethod())) {
      byte[] body = req.getInputStream().readNBytes(524289);
      if (body.length > 524288) {
        reject(res, 413, "Request exceeds 512 KiB");
        return;
      }
      bounded =
          new HttpServletRequestWrapper(req) {
            @Override
            public ServletInputStream getInputStream() {
              ByteArrayInputStream bytes = new ByteArrayInputStream(body);
              return new ServletInputStream() {
                public int read() {
                  return bytes.read();
                }

                public boolean isFinished() {
                  return bytes.available() == 0;
                }

                public boolean isReady() {
                  return true;
                }

                public void setReadListener(ReadListener listener) {
                  throw new UnsupportedOperationException("Async request bodies are unsupported");
                }
              };
            }

            @Override
            public BufferedReader getReader() {
              return new BufferedReader(
                  new InputStreamReader(getInputStream(), StandardCharsets.UTF_8));
            }
          };
    }
    long started = System.nanoTime();
    try {
      chain.doFilter(bounded, res);
    } finally {
      LOG.info(
          "request correlation={} method={} status={} durationMs={}",
          correlation,
          req.getMethod(),
          res.getStatus(),
          (System.nanoTime() - started) / 1000000);
    }
  }

  private void reject(HttpServletResponse res, int status, String message) throws IOException {
    res.setStatus(status);
    res.setContentType("application/json");
    res.getWriter().write("{\"message\":\"" + message + "\"}");
  }
}
