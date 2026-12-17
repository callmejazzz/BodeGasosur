import { ClerkProvider } from "@clerk/nextjs";
import { esMX } from "@clerk/localizations";
import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { AvisoVersionNueva } from "@/components/aviso-version-nueva";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

const localizacion = {
  ...esMX,
  signUp: {
    ...esMX.signUp,
    restrictedAccess: {
      ...esMX.signUp?.restrictedAccess,
      subtitle: "Actualmente, el acceso a este sistema está restringido únicamente por invitación",
    },
  },
};

export const metadata: Metadata = {
  title: "BodeGasosur - Control de inventario",
  description:
    "Control de entradas, salidas y traspasos de material entre las bodegas y estaciones de Combustibles Gasosur.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="es" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="flex min-h-full">
        {/* esMX: las pantallas de Clerk hablan el mismo idioma que el resto del sistema. */}
        {/* afterSignOutUrl: cerrar sesión tiene que llevar a algún lado. */}
        <ClerkProvider localization={localizacion} afterSignOutUrl="/sign-in">
          {children}
        </ClerkProvider>
        <AvisoVersionNueva />
      </body>
    </html>
  );
}
