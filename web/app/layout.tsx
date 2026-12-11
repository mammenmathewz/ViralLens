import type { Metadata } from "next";
import "./globals.css";
import { Providers } from "../components/session";

export const metadata: Metadata = {
  title: "ViralLens — Chat With Your Documents",
  description: "A workspace for chatting with your documents.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
