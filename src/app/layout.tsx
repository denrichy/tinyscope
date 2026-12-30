import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const inter = Inter({
  variable: "--font-sans",
  subsets: ["latin"],
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "TinyScope — Live Tiny Exchange Analytics & Microstructure",
  description:
    "Real-time public liquidity, orderbook depth, fee/delay configuration matrix, automated exchange canaries, oracle settlements, and Monad on-chain CollateralVault solvency for Tiny Exchange.",
  openGraph: {
    title: "TinyScope — Live Tiny Exchange Analytics",
    description:
      "Public orderbook microstructure, on-chain Monad Open Interest & Vault solvency, exchange parameter matrix, and verified settlement tape for Tiny Exchange.",
    type: "website",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${inter.variable} ${jetbrainsMono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
