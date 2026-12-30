import type { Metadata } from "next";
import { DM_Sans, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const dmSans = DM_Sans({
  variable: "--font-dm-sans",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jb-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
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
    <html lang="en" className={`${dmSans.variable} ${jetbrainsMono.variable}`} suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
