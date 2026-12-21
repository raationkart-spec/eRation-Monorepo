import { FileText } from "lucide-react";
import { storeInfo } from "@/lib/storeInfo";
import { Body, Bullets, LegalHeader, Section } from "@/components/legal/LegalUI";

export const metadata = {
  title: "Terms of Sale | Semart",
  description: "Terms of sale and Cash on Delivery terms for Semart orders.",
};

export default function TermsPage() {
  return (
    <>
      <LegalHeader
        icon={<FileText size={26} />}
        title="Terms of Sale"
        subtitle={`${storeInfo.brandName} · Cash on Delivery · Siliguri, West Bengal`}
      />
      <Body>
        <Section title="1. Acceptance">
          <p>
            By placing an order on {storeInfo.brandName} you agree to these terms. You must be 18
            or older and provide accurate contact and delivery details.
          </p>
        </Section>
        <Section title="2. Orders & pricing">
          <Bullets
            items={[
              "Prices are in Indian Rupees (₹) and inclusive of applicable taxes. Delivery and platform fees, if any, are shown before you confirm.",
              "An order is accepted when we confirm it. We may cancel an order if an item is out of stock or the address is not serviceable, and will tell you promptly.",
              "Product images are illustrative; weight/pack size is as printed on the product.",
            ]}
          />
        </Section>
        <Section title="3. Cash on Delivery (COD)">
          <Bullets
            items={[
              "Payment is collected in cash (or UPI at the door, where offered) when the order is delivered. We currently do not take online card payments.",
              "Please keep the exact amount ready; our delivery partner may not carry change.",
              "If you are unreachable or refuse a correctly delivered order, we may cancel it and may limit COD for future orders.",
              "Orders can be cancelled free of charge until they are packed/out for delivery, from the Orders page or by contacting us.",
            ]}
          />
        </Section>
        <Section title="4. Delivery">
          <p>
            We deliver only to serviceable pincodes in and around Siliguri. Delivery times are
            estimates and may vary with weather, traffic and demand.
          </p>
        </Section>
        <Section title="5. Returns, refunds & liability">
          <p>
            See our{" "}
            <a className="font-bold text-orange-600" href="/legal/refunds">
              Returns &amp; Refunds policy
            </a>
            . To the extent permitted by law, our liability is limited to the value of the order.
          </p>
        </Section>
        <Section title="6. Governing law">
          <p>
            These terms are governed by Indian law; courts at Siliguri, West Bengal have
            jurisdiction, without affecting your rights under the Consumer Protection Act, 2019.
          </p>
        </Section>
        <Section title="7. Contact">
          <p>
            {storeInfo.legalName} · {storeInfo.phone} · {storeInfo.email}. See{" "}
            <a className="font-bold text-orange-600" href="/legal/seller-info">
              seller information
            </a>
            .
          </p>
        </Section>
      </Body>
    </>
  );
}
