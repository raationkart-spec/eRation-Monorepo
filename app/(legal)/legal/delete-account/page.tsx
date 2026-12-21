import { UserX } from "lucide-react";
import { storeInfo } from "@/lib/storeInfo";
import { Body, Bullets, Callout, LegalHeader, Section } from "@/components/legal/LegalUI";

export const metadata = {
  title: "Delete Your Account | Semart",
  description: "How to delete your Semart account and what happens to your data.",
};

export default function DeleteAccountPage() {
  return (
    <>
      <LegalHeader
        icon={<UserX size={26} />}
        title="Delete Your Account"
        subtitle={`${storeInfo.brandName} · Data deletion request`}
      />
      <Body>
        <Section title="Delete from the app or website">
          <ol className="list-decimal space-y-1 pl-5 marker:font-bold marker:text-orange-500">
            <li>Sign in to your Semart account (web or mobile app).</li>
            <li>
              Open <strong>Account</strong> and tap <strong>Delete my account</strong>.
            </li>
            <li>
              Type <strong>DELETE</strong> to confirm. Deletion is immediate and cannot be undone.
            </li>
          </ol>
        </Section>
        <Section title="What is deleted">
          <Bullets
            items={[
              "Your name, email, phone number and profile photo.",
              "All saved delivery addresses.",
              "Your login sessions and linked sign-in accounts (e.g. Google).",
            ]}
          />
        </Section>
        <Section title="What we keep">
          <p>
            Past orders and invoices are kept for tax and accounting compliance as required by
            Indian law. On those records your name and phone number are masked, so they no longer
            identify you.
          </p>
        </Section>
        <Callout>
          Can&apos;t sign in? Email{" "}
          <a className="font-bold underline" href={`mailto:${storeInfo.grievanceOfficer.email}?subject=Account%20deletion%20request`}>
            {storeInfo.grievanceOfficer.email}
          </a>{" "}
          from the address or phone number on your account and we will delete it within 30 days.
        </Callout>
      </Body>
    </>
  );
}
