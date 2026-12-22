"use client";

import { useState, useEffect, useRef } from "react";
import { Card, Button } from "@/shared/components";
import { CONSOLE_LOG_CONFIG } from "@/shared/constants/config";

const GREEN = "text-[#23D18B]";
const YELLOW = "text-[#E5E510]";
const RED = "text-[#F87171]";
const MAGENTA = "text-[#D9A9EC]";
const MUTED = "text-[#9CA3AF]";

const LEVEL_COLORS = {
  log: GREEN,
  info: GREEN,
  warn: YELLOW,
  error: RED,
  debug: MAGENTA,
};

const CONTEXT_COLOR = "text-[#7FB4CA]";

// "[12:34:56] " | symbols before the tag | "[CONTEXT]" | message
const LINE_RE = /^(\[\d{1,2}:\d{2}:\d{2}\]\s*)?(?:([^\w[\]]*)(\[[A-Za-z][^\]\n]*\]))?([\s\S]*)$/;

function renderEntry({ line, level }) {
  const [, time, symbol, context, message] = line.match(LINE_RE);
  return (
    <span className={LEVEL_COLORS[level] || LEVEL_COLORS.log}>
      {time && <span className={MUTED}>{time}</span>}
      {symbol}
      {context && <span className={CONTEXT_COLOR}>{context}</span>}
      {message}
    </span>
  );
}

export default function ConsoleLogClient() {
  const [logs, setLogs] = useState([]);
  const [connected, setConnected] = useState(false);
  const [connectionError, setConnectionError] = useState(null);
  const logRef = useRef(null);

  const handleClear = async () => {
    try {
      await fetch("/api/translator/console-logs", { method: "DELETE" });
      // UI cleared via SSE "clear" event
    } catch (err) {
      console.error("Failed to clear console logs:", err);
    }
  };

  useEffect(() => {
    const es = new EventSource("/api/translator/console-logs/stream");

    es.onopen = () => {
      setConnected(true);
      setConnectionError(null);
    };

    es.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.type === "init") {
        setLogs(msg.logs.slice(-CONSOLE_LOG_CONFIG.maxLines));
      } else if (msg.type === "line") {
        setLogs((prev) => {
          const next = [...prev, msg.line];
          return next.length > CONSOLE_LOG_CONFIG.maxLines ? next.slice(-CONSOLE_LOG_CONFIG.maxLines) : next;
        });
      } else if (msg.type === "lines") {
        setLogs((prev) => {
          const next = [...prev, ...msg.lines];
          return next.length > CONSOLE_LOG_CONFIG.maxLines ? next.slice(-CONSOLE_LOG_CONFIG.maxLines) : next;
        });
      } else if (msg.type === "clear") {
        setLogs([]);
      }
    };

    // EventSource cannot read the HTTP status, so a 401 (expired dashboard
    // session) looked identical to "no logs yet" — the page just stayed empty
    // forever with no hint. Probe the endpoint once on failure to tell the two
    // apart and surface the real cause.
    es.onerror = () => {
      setConnected(false);
      if (es.readyState === EventSource.CLOSED) {
        fetch("/api/translator/console-logs", { cache: "no-store" })
          .then((res) => {
            if (res.status === 401 || res.status === 403) {
              setConnectionError("Your dashboard session expired. Sign in again, then reload this page.");
            } else if (!res.ok) {
              setConnectionError(`Could not reach the log stream (HTTP ${res.status}).`);
            } else {
              setConnectionError("Log stream disconnected. Reload the page to reconnect.");
            }
          })
          .catch(() => setConnectionError("Log stream disconnected. Reload the page to reconnect."));
      }
    };

    return () => es.close();
  }, []);

  // Auto-scroll to bottom on new logs
  useEffect(() => {
    if (!logRef.current) return;
    logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [logs]);

  return (
    <div className="">
      <Card>
        <div className="flex items-center justify-end px-4 pt-3 pb-2">
          <Button size="sm" variant="outline" icon="delete" onClick={handleClear}>
            Clear
          </Button>
        </div>
        {connectionError && (
          <div className="mx-4 mb-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-400">
            {connectionError}
          </div>
        )}
        <div
          ref={logRef}
          role="log" aria-live="polite" className="bg-[#38383A] rounded-b-[14px] p-4 text-xs font-mono h-[calc(100dvh-14rem)] min-h-[280px] overflow-y-auto"
        >
          {logs.length === 0 ? (
            <span className={MUTED}>
              {connectionError
                ? "Not connected — no logs can be shown."
                : connected
                  ? "No console logs yet."
                  : "Connecting to log stream…"}
            </span>
          ) : (
            <div className="space-y-0.5">
              {logs.map((entry, i) => (
                <div key={i}>{renderEntry(entry)}</div>
              ))}
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
