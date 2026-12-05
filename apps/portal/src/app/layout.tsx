import type { Metadata } from "next";
import { Fraunces, Manrope } from "next/font/google";
import "./globals.css";

const body = Manrope({
  subsets: ["latin"],
  variable: "--font-body-loaded",
  display: "swap",
});

const display = Fraunces({
  subsets: ["latin"],
  variable: "--font-display-loaded",
  display: "swap",
});

export const metadata: Metadata = {
  title: "AI Employee — Northside Help Desk",
  description:
    "Foundation portal — hire a named digital employee, ground on KB, chat with citations, Live HITL, audit",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en-AU" className={`${body.variable} ${display.variable}`}>
      <body
        style={
          {
            ["--font-body" as string]:
              "var(--font-body-loaded), 'Segoe UI', sans-serif",
            ["--font-display" as string]:
              "var(--font-display-loaded), Georgia, serif",
          } as React.CSSProperties
        }
      >
        {children}
      </body>
    </html>
  );
}
