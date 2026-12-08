import { redirect } from "next/navigation";
import { db, schema } from "@/db";
import { hashPassword, startSession } from "@/lib/auth";
import { Logo } from "@/components/icon";
import { CM } from "@/components/ui";

async function setup(fd: FormData) {
  "use server";
  if ((await db.$count(schema.users)) > 0) redirect("/anmelden");
  const setupKey = process.env.SETUP_KEY;
  if (setupKey && fd.get("key") !== setupKey) redirect("/einrichten?err=Einrichtungsschlüssel stimmt nicht.");
  const pw = String(fd.get("password"));
  if (pw.length < 10) redirect("/einrichten?err=Das Passwort braucht mindestens 10 Zeichen.");
  const [u] = await db.insert(schema.users).values({
    email: String(fd.get("email")).trim().toLowerCase(), name: String(fd.get("name")).trim(), passwordHash: await hashPassword(pw),
  }).returning();
  await startSession(u.id);
  redirect("/kunden/neu?ok=Konto angelegt. Jetzt den ersten Kunden anlegen.");
}

export default async function Page() {
  if ((await db.$count(schema.users)) > 0) redirect("/anmelden");
  return (
    <div className="auth">
      <section className="panel">
        <CM />
        <div className="brand" style={{ color: "var(--ink)", marginBottom: 18, padding: 0 }}><Logo />GEO Offset</div>
        <h1>Einrichten</h1>
        <p className="note" style={{ marginTop: 0 }}>Einmalig: Zugang für die Agentur anlegen.</p>
        <form action={setup} className="form">
          <label>Name<input className="in" name="name" required autoFocus /></label>
          <label>E-Mail<input className="in" name="email" type="email" autoComplete="username" required /></label>
          <label>Passwort <span className="hint">mindestens 10 Zeichen</span><input className="in" name="password" type="password" autoComplete="new-password" minLength={10} required /></label>
          {process.env.SETUP_KEY && <label>Einrichtungsschlüssel <span className="hint">steht in der .env auf dem Server</span><input className="in" name="key" required /></label>}
          <button className="btn pri" type="submit">Konto anlegen</button>
        </form>
      </section>
    </div>
  );
}
