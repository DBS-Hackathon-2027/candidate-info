package com.example.check;

import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** Creates a table, writes and reads one row, then drops the table: the rights you need on the day. */
@RestController
public class HealthController {
    private final JdbcTemplate jdbc;

    public HealthController(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @GetMapping("/health")
    public ResponseEntity<Map<String, Object>> health() {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("app", "env-check");
        try {
            body.put("dbVersion", jdbc.queryForObject("SELECT VERSION()", String.class));
            jdbc.execute("CREATE TABLE IF NOT EXISTS env_check (id INT PRIMARY KEY, note VARCHAR(50))");
            jdbc.update("REPLACE INTO env_check (id, note) VALUES (1, ?)", "ok");
            String note = jdbc.queryForObject("SELECT note FROM env_check WHERE id = 1", String.class);
            jdbc.execute("DROP TABLE env_check");
            body.put("db", note);
            return ResponseEntity.ok(body);
        } catch (Exception e) {
            Throwable root = e;
            while (root.getCause() != null) root = root.getCause();
            body.put("db", "error");
            body.put("error", root.getMessage());
            return ResponseEntity.status(503).body(body);
        }
    }
}
