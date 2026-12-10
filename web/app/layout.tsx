import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ViralLens — Chat With Your Documents",
  description: "A workspace for chatting with your documents.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
