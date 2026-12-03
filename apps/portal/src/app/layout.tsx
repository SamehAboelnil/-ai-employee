import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "AI Employee — Portal",
  description: "Foundation M0 thin portal — chat, live activity, audit",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
