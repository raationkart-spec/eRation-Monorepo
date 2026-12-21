import { RotateCcw } from "lucide-react";
import { storeInfo } from "@/lib/storeInfo";
import { Body, Bullets, Callout, LegalHeader, Section } from "@/components/legal/LegalUI";

export const metadata = {
  title: "Returns & Refunds | Semart",
  description: "Return and refund policy for groceries ordered from Semart.",
};

export default function RefundsPage() {
  return (
    <>
      <LegalHeader
        icon={<RotateCcw size={26} />}
        title="Returns & Refunds"
        subtitle={`${storeInfo.brandName} · Groceries & daily essentials`}
      />
      <Body>
        <Callout>
          Report any problem within <strong>24 hours of delivery</strong> (48 hours for packaged,
          non-perishable items) with a photo, through the Orders page or by calling us.
        </Callout>
        <Section title="1. Perishables">
          <p>
            Fresh produce, dairy, bakery, meat and other perishables cannot be returned for change
            of mind. If they arrive spoiled, damaged or past their date, we will refund or replace
            them after verification.
          </p>
        </Section>
        <Section title="2. Damaged, wrong or missing items">
          <Bullets
            items={[
              "Damaged, expired or incorrect item: refund or replacement of that item.",
              "Missing item: refund of that item's price.",
              "Please keep the product and packaging until we confirm; we may ask for a photo.",
            ]}
          />
        </Section>
        <Section title="3. Packaged goods">
          <p>
            Unopened, undamaged packaged goods in original condition may be returned within 48
            hours of delivery. Opened food, personal-care and hygiene items are not returnable
            unless defective.
          </p>
        </Section>
        <Section title="4. How refunds work (COD)">
          <Bullets
            items={[
              "Since you pay cash on delivery, refunds are paid by UPI or bank transfer to the account you give us, or as store credit if you prefer.",
              "Refunds are processed within 5–7 working days of approval.",
              "If you refuse or cannot pay for an order at the door, nothing is charged.",
              "For items we couldn't deliver, the amount is simply removed from your bill.",
            ]}
          />
        </Section>
        <Section title="5. Cancellations">
          <p>
            You can cancel before the order is packed/out for delivery at no cost. After that,
            please refuse delivery or contact us.
          </p>
        </Section>
        <Section title="6. Contact">
          <p>
            {storeInfo.phone} · {storeInfo.email}. Unresolved? Reach our{" "}
            <a className="font-bold text-orange-600" href="/legal/seller-info">
              Grievance Officer
            </a>{" "}
            (acknowledged in 48 hours, resolved within one month).
          </p>
        </Section>
      </Body>
    </>
  );
}
