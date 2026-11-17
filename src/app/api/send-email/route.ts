import { NextResponse } from "next/server";
import { Resend } from "resend";

const resendKey = process.env.RESEND_API_KEY;
const fromEmail = process.env.RESEND_FROM_EMAIL || "onboarding@resend.dev";

const resend = resendKey ? new Resend(resendKey) : null;

export async function POST(request: Request) {
  if (!resend) {
    return NextResponse.json(
      { error: "Resend API key is not configured in .env.local" },
      { status: 500 }
    );
  }

  try {
    const { to, subject, html } = await request.json();

    const recipients = (Array.isArray(to) ? to : [to])
      .map((item) => String(item || "").trim())
      .filter(Boolean);

    if (recipients.length === 0 || !subject || !html) {
      return NextResponse.json(
        { error: "Missing required fields: to, subject, html" },
        { status: 400 }
      );
    }

    let { data, error } = await resend.emails.send({
      from: `Reparto Control <${fromEmail}>`,
      to: recipients,
      subject: subject,
      html: html,
    });

    // Fallback to onboarding@resend.dev if custom domain is not verified yet
    if (error && fromEmail !== "onboarding@resend.dev") {
      console.warn("Primary fromEmail failed, retrying with onboarding@resend.dev:", error.message || error);
      const retry = await resend.emails.send({
        from: "Reparto Control <onboarding@resend.dev>",
        to: recipients,
        subject: subject,
        html: html,
      });
      data = retry.data;
      error = retry.error;
    }

    if (error) {
      console.error("Resend API Error:", error);
      return NextResponse.json({ error: error.message || error }, { status: 400 });
    }

    return NextResponse.json({ success: true, data, recipients });
  } catch (err: unknown) {
    console.error("Server error sending email:", err);
    const errorObj = err instanceof Error ? err : new Error(String(err));
    return NextResponse.json({ error: errorObj.message }, { status: 500 });
  }
}
