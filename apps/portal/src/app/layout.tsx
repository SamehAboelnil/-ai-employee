import type { Metadata } from "next";
import { Source_Sans_3, Source_Serif_4 } from "next/font/google";
import "./globals.css";

const body = Source_Sans_3({
  subsets: ["latin"],
  variable: "--font-body-loaded",
  display: "swap",
});

const display = Source_Serif_4({
  subsets: ["latin"],
  variable: "--font-display-loaded",
  display: "swap",
});

export const metadata: Metadata = {
  title: "AI Employee — Northside Help Desk",
  description:
    "Foundation M0 portal — hire, KB sync, chat, live agent activity, audit",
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
            ["--font-body" as string]: "var(--font-body-loaded), 'Segoe UI', sans-serif",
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
