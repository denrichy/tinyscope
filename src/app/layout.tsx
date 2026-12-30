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
  title: "TinyScope — Live Tiny Exchange Liquidity & Solvency",
  description:
    "Real-time public orderbook liquidity, fee-adjusted slippage simulator, verified oracle settlements, and Monad 1:1 CollateralVault solvency for Tiny Exchange.",
  openGraph: {
    title: "TinyScope — Live Tiny Exchange Liquidity & Solvency",
    description:
      "Public orderbook depth, fee-adjusted execution impact simulator, verified oracle settlements, and Monad 1:1 CollateralVault proof of reserves for Tiny Exchange.",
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
