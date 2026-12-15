import { SignUp } from "@clerk/nextjs";
import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";

// Clerk siempre dibuja «Soporte por correo electrónico» en la tarjeta de registro
// restringido, la única del registro sin clase de paso (cl-signUp-<paso>).
const sinSoporte = { elements: { card: { "&:not([class*='cl-signUp-']) .cl-button": { display: "none" } } } };

export default async function PaginaRegistro() {
  const { userId } = await auth();
  if (userId) redirect("/");

  return <SignUp appearance={sinSoporte} />;
}
