import { ShieldCheck } from "lucide-react";
import { storeInfo } from "@/lib/storeInfo";
import { Body, Bullets, LegalHeader, Section } from "@/components/legal/LegalUI";

export const metadata = {
  title: "Privacy Policy | Semart",
  description: "How Semart collects, uses, retains and protects your personal data (DPDP Act 2023).",
};

export default function PrivacyPage() {
  const g = storeInfo.grievanceOfficer;
  return (
    <>
      <LegalHeader
        icon={<ShieldCheck size={26} />}
        title="Privacy Policy"
        subtitle={`${storeInfo.brandName} · Siliguri, West Bengal · Digital Personal Data Protection Act, 2023`}
      />
      <Body>
        <Section title="1. Who we are">
          <p>
            {storeInfo.legalName} (&quot;{storeInfo.brandName}&quot;, &quot;we&quot;) is the Data
            Fiduciary for personal data processed through our website and mobile app.
          </p>
        </Section>

        <Section title="2. What we collect">
          <Bullets
            items={[
              "Identity and contact: name, phone number, email address (and Google profile name/photo if you sign in with Google).",
              "Delivery details: saved addresses, landmarks and pincode.",
              "Order history: items, amounts, payment mode (Cash on Delivery) and delivery status.",
              "Approximate location: your pincode / area, used only to check whether we deliver to you.",
              "Technical data: device type, app version and error logs, used to keep the service secure and working.",
            ]}
          />
        </Section>

        <Section title="3. Why we use it">
          <Bullets
            items={[
              "To create your account, sign you in and verify your identity (OTP).",
              "To process, deliver and support your orders, including contacting you about a delivery.",
              "To check serviceability, prevent fraud and abuse, and comply with legal obligations.",
              "To send order updates. We do not sell your personal data.",
            ]}
          />
        </Section>

        <Section title="4. Retention">
          <p>
            We keep account data while your account is active. Order, invoice and tax records are
            retained for the period required by Indian tax and accounting laws, even after you
            delete your account; on deletion, the name and phone number on those orders are
            masked. Technical logs are kept for a short period (typically up to 90 days).
          </p>
        </Section>

        <Section title="5. Sharing">
          <p>
            We share data only with service providers needed to run the store (hosting, database,
            email/SMS delivery, error monitoring) and with delivery staff for your order, or when
            required by law. These providers process data only on our instructions.
          </p>
        </Section>

        <Section title="6. Your rights">
          <Bullets
            items={[
              "Access: ask for a summary of the personal data we hold about you.",
              "Correction: update your name, addresses and contact details in the app, or ask us to correct them.",
              <>
                Erasure: delete your account from <strong>Account → Delete my account</strong>{" "}
                (web or app), or see{" "}
                <a className="font-bold text-orange-600" href="/legal/delete-account">
                  how to delete your account
                </a>
                .
              </>,
              "Grievance: complain to our Grievance Officer below.",
              "Nominate another person to exercise your rights in the event of death or incapacity.",
            ]}
          />
        </Section>

        <Section title="7. Security & children">
          <p>
            We use access controls, encryption in transit and role-based admin access. The service
            is not directed at children under 18; do not create an account for a child.
          </p>
        </Section>

        <Section title="8. Contact & grievance">
          <p>
            Grievance Officer: <strong>{g.name}</strong> ·{" "}
            <a className="font-bold text-orange-600" href={`mailto:${g.email}`}>
              {g.email}
            </a>{" "}
            · {g.phone}. We acknowledge within 48 hours and resolve within one month. If unresolved,
            you may approach the Data Protection Board of India.
          </p>
        </Section>
      </Body>
    </>
  );
}
