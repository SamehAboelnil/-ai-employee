import { connect } from "node:net";

export type SmtpSendArgs = {
  host: string;
  port: number;
  from: string;
  to: string;
  subject: string;
  text: string;
  /** Optional timeout for the whole SMTP dialogue (ms). */
  timeoutMs?: number;
};

/**
 * Minimal SMTP client for local Mailpit (and plain SMTP relays).
 * No TLS / AUTH — enough for Compose Mailpit on :1025.
 */
export async function sendSmtp(args: SmtpSendArgs): Promise<{ messageId: string }> {
  const timeoutMs = args.timeoutMs ?? 10_000;
  const messageId = `<${Date.now()}.${Math.random().toString(36).slice(2)}@ai-employee.local>`;
  const date = new Date().toUTCString();
  const crlf = "\r\n";
  const data = [
    `From: ${args.from}`,
    `To: ${args.to}`,
    `Subject: ${args.subject}`,
    `Date: ${date}`,
    `Message-ID: ${messageId}`,
    `MIME-Version: 1.0`,
    `Content-Type: text/plain; charset=utf-8`,
    ``,
    args.text.replace(/\r?\n/g, crlf),
  ].join(crlf);

  await new Promise<void>((resolve, reject) => {
    const socket = connect({ host: args.host, port: args.port });
    let buf = "";
    let step:
      | "greeting"
      | "ehlo"
      | "mail"
      | "rcpt"
      | "data"
      | "body"
      | "quit"
      | "done" = "greeting";
    let settled = false;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(err);
    };

    const timer = setTimeout(() => {
      fail(new Error("smtp_timeout"));
    }, timeoutMs);

    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.end();
      resolve();
    };

    const write = (line: string) => {
      socket.write(`${line}${crlf}`);
    };

    const onLine = (line: string) => {
      const code = Number.parseInt(line.slice(0, 3), 10);
      if (!Number.isFinite(code)) return;

      // Multi-line SMTP replies (250-…) — wait for final 250␠
      if (line.length >= 4 && line[3] === "-") return;

      switch (step) {
        case "greeting":
          if (code !== 220) return fail(new Error(`smtp_greeting_${code}`));
          step = "ehlo";
          write("EHLO ai-employee.local");
          break;
        case "ehlo":
          if (code !== 250) return fail(new Error(`smtp_ehlo_${code}`));
          step = "mail";
          write(`MAIL FROM:<${extractAddr(args.from)}>`);
          break;
        case "mail":
          if (code !== 250) return fail(new Error(`smtp_mail_${code}`));
          step = "rcpt";
          write(`RCPT TO:<${extractAddr(args.to)}>`);
          break;
        case "rcpt":
          if (code !== 250 && code !== 251) {
            return fail(new Error(`smtp_rcpt_${code}`));
          }
          step = "data";
          write("DATA");
          break;
        case "data":
          if (code !== 354) return fail(new Error(`smtp_data_${code}`));
          step = "body";
          // Dot-stuff lines that start with '.'
          const stuffed = data
            .split(crlf)
            .map((l) => (l.startsWith(".") ? `.${l}` : l))
            .join(crlf);
          socket.write(`${stuffed}${crlf}.${crlf}`);
          break;
        case "body":
          if (code !== 250) return fail(new Error(`smtp_body_${code}`));
          step = "quit";
          write("QUIT");
          break;
        case "quit":
          step = "done";
          finish();
          break;
        default:
          break;
      }
    };

    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      buf += chunk;
      let idx: number;
      while ((idx = buf.indexOf("\n")) >= 0) {
        const rawLine = buf.slice(0, idx).replace(/\r$/, "");
        buf = buf.slice(idx + 1);
        if (rawLine) onLine(rawLine);
      }
    });
    socket.on("error", (err) => fail(err instanceof Error ? err : new Error(String(err))));
    socket.on("close", () => {
      if (!settled && step === "done") finish();
      else if (!settled) fail(new Error("smtp_closed_early"));
    });
  });

  return { messageId };
}

function extractAddr(value: string): string {
  const m = value.match(/<([^>]+)>/);
  if (m?.[1]) return m[1].trim();
  return value.trim();
}
