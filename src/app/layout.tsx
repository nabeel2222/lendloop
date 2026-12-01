import type { Metadata } from "next";
import { ClerkProvider } from "@clerk/nextjs";

export const metadata: Metadata = {
  title: "LendLoop — Borrow what you need. Lend what you don’t.",
  description: "Neighborhood tool-lending board with automated workflows.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <ClerkProvider>
      <html lang="en">
        <body style={{ fontFamily: "system-ui, sans-serif", maxWidth: 960, margin: "0 auto", padding: 24 }}>
          {children}
        </body>
      </html>
    </ClerkProvider>
  );
}
