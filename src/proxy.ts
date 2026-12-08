import { clerkMiddleware } from "@clerk/nextjs/server";
import { origenesAutorizados } from "@/lib/origenes-autorizados";

export default clerkMiddleware(
  () => undefined,
  () => ({ authorizedParties: origenesAutorizados() }),
);

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
    "/__clerk/:path*",
  ],
};
