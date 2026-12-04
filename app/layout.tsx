import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "@fontsource-variable/bricolage-grotesque";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "./style.css";
import "./brand.css";
import "./ui/theme.css";
export const metadata: Metadata = {
  title: "El Gato de la W · Moderación en vivo",
  icons: { icon: "/el-gato-de-la-w-icon.png" },
  description: "Moderación del chat para comunidades de Kick.",
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  );
}
