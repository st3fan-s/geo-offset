import { redirect } from "next/navigation";
import { login, currentUser } from "@/lib/auth";
import { db, schema } from "@/db";
import { Logo } from "@/components/icon";
import { CM } from "@/components/ui";

async function doLogin(fd: FormData) {
  "use server";
  const ok = await login(String(fd.get("email")), String(fd.get("password")));
  redirect(ok ? "/" : "/anmelden?err=E-Mail oder Passwort stimmt nicht.");
}

export default async function Page() {
  if (await currentUser()) redirect("/");
  if ((await db.$count(schema.users)) === 0) redirect("/einrichten");
  return (
    <div className="auth">
      <section className="panel">
        <CM />
        <div className="brand" style={{ color: "var(--ink)", marginBottom: 18, padding: 0 }}><Logo />GEO Offset</div>
        <h1>Anmelden</h1>
        <form action={doLogin} className="form" style={{ marginTop: 14 }}>
          <label>E-Mail<input className="in" name="email" type="email" autoComplete="username" required autoFocus /></label>
          <label>Passwort<input className="in" name="password" type="password" autoComplete="current-password" required /></label>
          <button className="btn pri" type="submit">Anmelden</button>
        </form>
      </section>
    </div>
  );
}
