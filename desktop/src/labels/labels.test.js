const assert = require("assert");
const { encodeTsplLabels, transliterateRupee } = require("./tspl");
const { encodeZplLabels } = require("./zpl");

// 1. Rupee transliteration
assert.strictEqual(transliterateRupee("₹120.50"), "Rs.120.50");
assert.strictEqual(transliterateRupee('Tata "Gold" Tea ₹99'), "Tata 'Gold' Tea Rs.99");

// 2. TSPL golden string (38x25 EAN-13)
const tsplOut = encodeTsplLabels(
  [
    {
      name: "Toor Dal 1kg",
      mrpPaise: 18000,
      pricePaise: 16500,
      barcode: "2000000000015",
      qty: 2,
      packDate: "21/12/2026",
    },
  ],
  { template: "38x25" }
);

const expectedTspl = [
  "SIZE 38 mm,25 mm",
  "GAP 2 mm,0 mm",
  "DIRECTION 1",
  "CLS",
  'TEXT 16,12,"2",0,1,1,"Toor Dal 1kg"',
  'TEXT 16,42,"1",0,1,1,"MRP Rs.180  Our Rs.165"',
  'TEXT 16,64,"1",0,1,1,"Pk: 21/12/2026"',
  'BARCODE 16,88,"EAN13",64,1,0,2,2,"2000000000015"',
  "PRINT 2,1",
].join("\r\n") + "\r\n";

assert.strictEqual(tsplOut, expectedTspl);

// 3. ZPL golden string (50x25 Code128)
const zplOut = encodeZplLabels(
  [
    {
      name: "Atta ₹50 Pack",
      mrpPaise: 5500,
      pricePaise: 5000,
      barcode: "SKU-ATTA-50",
      qty: 3,
    },
  ],
  { template: "50x25" }
);

const expectedZpl = [
  "^XA",
  "^PW400",
  "^LL200",
  "^FO16,12^A0N,22,22^FDAtta Rs.50 Pack^FS",
  "^FO16,40^A0N,18,18^FDMRP Rs.55  Our Rs.50^FS",
  "^FO16,70^BY2^BCN,60,Y,N,N^FDSKU-ATTA-50^FS",
  "^PQ3",
  "^XZ",
].join("\n") + "\n";

assert.strictEqual(zplOut, expectedZpl);

console.log("desktop/src/labels/labels.test.js: all assertions passed");
