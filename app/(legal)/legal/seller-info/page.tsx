import { Store } from "lucide-react";
import { storeInfo } from "@/lib/storeInfo";
import { Body, Callout, InfoRow, LegalHeader, Section } from "@/components/legal/LegalUI";

export const metadata = {
  title: "Seller Information | Semart",
  description: "Legal seller details, FSSAI licence and grievance officer for Semart.",
};

export default function SellerInfoPage() {
  const g = storeInfo.grievanceOfficer;
  return (
    <>
      <LegalHeader
        icon={<Store size={26} />}
        title="Seller Information"
        subtitle="Details required under the Consumer Protection (E-Commerce) Rules, 2020"
      />
      <Body>
        <Section title="Seller details">
          <dl className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white px-4">
            <InfoRow label="Brand" value={storeInfo.brandName} />
            <InfoRow label="Legal name" value={storeInfo.legalName} />
            <InfoRow label="Address" value={storeInfo.address} />
            <InfoRow label="Phone" value={<a href={`tel:${storeInfo.phone.replace(/\s/g, "")}`}>{storeInfo.phone}</a>} />
            <InfoRow label="Email" value={<a href={`mailto:${storeInfo.email}`}>{storeInfo.email}</a>} />
            <InfoRow label="FSSAI licence no." value={storeInfo.fssai} />
            {storeInfo.gstin ? <InfoRow label="GSTIN" value={storeInfo.gstin} /> : null}
          </dl>
        </Section>

        <Section title="Grievance Officer">
          <dl className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white px-4">
            <InfoRow label="Name" value={g.name} />
            <InfoRow label="Email" value={<a href={`mailto:${g.email}`}>{g.email}</a>} />
            <InfoRow label="Phone" value={<a href={`tel:${g.phone.replace(/\s/g, "")}`}>{g.phone}</a>} />
          </dl>
          <Callout>
            We acknowledge every complaint within <strong>48 hours</strong> of receiving it and
            resolve it within <strong>one month</strong> of the date of receipt.
          </Callout>
        </Section>

        <Section title="Where we operate">
          <p>
            {storeInfo.brandName} is a general store serving customers in Siliguri, West Bengal.
            Orders are delivered only to serviceable pincodes; payment is Cash on Delivery.
          </p>
        </Section>
      </Body>
    </>
  );
}
