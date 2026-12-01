import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ArchVerse — Explore. Understand. Architect.",
  description:
    "Interactive 3D software system design learning platform transforming architecture concepts into deterministic engineering blueprints.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-white text-slate-900 antialiased">
        {children}
      </body>
    </html>
  );
}
