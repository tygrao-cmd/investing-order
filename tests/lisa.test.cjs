const ts = require("typescript");
require.extensions[".ts"] = (mod, file) =>
  mod._compile(
    ts.transpileModule(require("fs").readFileSync(file, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText,
    file,
  );
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { lisaSample } = require("../src/lib/lisa/samples.ts");
const { analyzeIllustration } = require("../src/lib/lisa/checklist.ts");
const { cashValueIRR } = require("../src/lib/lisa/efficiency.ts");
const { corridorPercent } = require("../src/domain/insurance/corridor.ts");
const { validateExtraction } = require("../src/lib/lisa/schema.ts");
const {
  retrievePages,
  citationsAreValid,
} = require("../src/lib/lisa/retrieval.ts");
const fresh = () => structuredClone(lisaSample(false).illustration);

test("passing synthetic design and CVAT sample have distinct verdicts", () => {
  assert.equal(
    analyzeIllustration(fresh(), true).efficiency.overallVerdict,
    "PASS",
  );
  assert.equal(
    analyzeIllustration(lisaSample(true).illustration, true).efficiency
      .overallVerdict,
    "AUTOMATIC_FAIL",
  );
  assert.equal(
    analyzeIllustration(fresh(), false).efficiency.overallVerdict,
    "INCOMPLETE_DATA",
  );
});
test("six fail conditions independently override all passing metrics", () => {
  const mutations = [
    (p) => (p.metadata.taxTest = "CVAT"),
    (p) => (p.metadata.guidelineSinglePremium = null),
    (p) => (p.metadata.isMinimumAllowableDbAtIssue = false),
    (p) => (p.metadata.dbSwitchYearInWriting = null),
    (p) => (p.ledger[9].annualPremium = 100),
    (p) => (p.metadata.fees.subaccountErDisclosed = false),
  ];
  for (const mutate of mutations) {
    const p = fresh();
    mutate(p);
    const a = analyzeIllustration(p, true);
    assert.equal(a.efficiency.overallVerdict, "AUTOMATIC_FAIL");
    assert.ok(a.efficiency.automaticFailReasons.length);
    assert.match(a.revisionEmail, /Please/);
  }
});
test("unreadable disclosures are unresolved, not fabricated missing disclosures", () => {
  const p = fresh();
  p.extractionComplete = false;
  p.metadata.guidelineSinglePremium = null;
  p.metadata.fees.coiCurrentDisclosed = null;
  const a = analyzeIllustration(p, true);
  assert.equal(a.efficiency.overallVerdict, "INCOMPLETE_DATA");
  assert.equal(
    a.checklist.find((c) => c.id === "s0_gsp_glp").status,
    "NEEDS_VERIFICATION",
  );
});
test("drag threshold includes fractional gaps, and funding buffer is bounded", () => {
  for (const [value, status] of [
    [1.25, "PASS"],
    [1.2501, "WARN"],
    [1.75, "WARN"],
    [1.7501, "FAIL"],
    [null, "NEEDS_VERIFICATION"],
  ]) {
    const p = fresh();
    p.metadata.fees.estimatedAllInAnnualDragPct = value;
    assert.equal(
      analyzeIllustration(p, true).checklist.find(
        (c) => c.id === "s3_all_in_drag",
      ).status,
      status,
    );
  }
  for (const [value, status] of [
    [94.99, "WARN"],
    [95, "PASS"],
    [99, "PASS"],
    [99.5, "WARN"],
    [100.01, "FAIL"],
  ]) {
    const p = fresh();
    p.metadata.fundingPctOfGuidelineLimit = value;
    assert.equal(
      analyzeIllustration(p, true).checklist.find(
        (c) => c.id === "s0_target_funding",
      ).status,
      status,
    );
  }
});
test("corridor uses statutory ages 45/50/55, account value, and one-dollar tolerance", () => {
  assert.equal(corridorPercent(46), 209);
  assert.equal(corridorPercent(50), 185);
  const p = fresh();
  p.ledger = [
    {
      ...p.ledger[0],
      attainedAgeStartOfYear: 50,
      cashValueBeforeSurrender: 100000,
      cashSurrenderValue: 1000,
      deathBenefit: 184999,
    },
  ];
  assert.equal(
    analyzeIllustration(p, true).efficiency.corridorComplianceIssues.length,
    0,
  );
  p.ledger[0].deathBenefit = 184998.99;
  assert.equal(
    analyzeIllustration(p, true).efficiency.corridorComplianceIssues.length,
    1,
  );
  p.ageBasis = "UNKNOWN";
  assert.equal(
    analyzeIllustration(p, true).checklist.find((c) => c.id === "s0_corridor")
      .status,
    "NEEDS_VERIFICATION",
  );
});
test("IRR matches known cashflow timing and refuses missing years and distributions", () => {
  const rows = Array.from({ length: 10 }, (_, i) => ({
    ...fresh().ledger[0],
    policyYear: i + 1,
    annualPremium: 1000,
    cashSurrenderValue:
      1000 *
      Array.from({ length: 10 }, (_, n) => Math.pow(1.1, n + 1)).reduce(
        (a, b) => a + b,
        0,
      ),
  }));
  assert.ok(Math.abs(cashValueIRR(rows, 10, "BEGINNING_OF_YEAR") - 10) < 1e-8);
  assert.ok(cashValueIRR(rows, 10, "END_OF_YEAR") > 10);
  assert.equal(cashValueIRR(rows.slice(1), 10, "BEGINNING_OF_YEAR"), null);
  assert.equal(cashValueIRR(rows, 10, "UNKNOWN"), null);
  const p = fresh();
  p.hasDistributions = true;
  assert.equal(
    analyzeIllustration(p, true).efficiency.year20CashValueIRR,
    null,
  );
});
test("stress rates, net returns and age-90 survival cannot be conflated", () => {
  const p = fresh();
  p.metadata.stressTests.ratesIllustratedPct = [7.5, 6];
  p.metadata.stressTests.survivesToAge90PlusAt0Pct = false;
  const a = analyzeIllustration(p, true);
  assert.match(
    a.checklist.find((c) => c.id === "s4_required_rates").summary,
    /4%, 0%/,
  );
  assert.equal(
    a.checklist.find((c) => c.id === "s4_age90_survival").status,
    "FAIL",
  );
  assert.notEqual(a.efficiency.overallVerdict, "PASS");
});
test("extraction drops invented ledger amounts and unsupported field citations", () => {
  const { illustration: p, pages } = lisaSample(false);
  const { sourcePages, ...metadata } = p.metadata;
  const raw = {
    ...p,
    metadata,
    ledger: [{ ...p.ledger[0], sourceQuote: "invented row not present" }],
    evidence: {
      ...p.evidence,
      guidelineSinglePremium: [{ pageNumber: 999, quote: "GSP 72000" }],
    },
  };
  const result = validateExtraction(raw, pages, "Test");
  assert.equal(result.ledger.length, 0);
  assert.equal(result.metadata.guidelineSinglePremium, null);
  assert.equal(result.extractionComplete, false);
});
test("retrieval caps context and citations never reference nonexistent pages", () => {
  const pages = lisaSample(false).pages;
  assert.ok(retrievePages("GSP GLP", pages).length <= 6);
  assert.equal(citationsAreValid("GSP is 72000 [Page 1]", pages), true);
  assert.equal(citationsAreValid("GSP is 72000 [Page 999]", pages), false);
  assert.equal(citationsAreValid("No page reference", pages), false);
  assert.equal(
    citationsAreValid(
      "GSP [Page 1]\n\nAn unsupported factual paragraph.",
      pages,
    ),
    false,
  );
});

test("PDF extraction avoids timer yields that stall in Workers", async () => {
  const { PDFDocument, StandardFonts } = require("pdf-lib");
  const { parsePDF } = require("../workers/lisa/parse.ts");
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc
    .addPage()
    .drawText("Fictional illustration for a PDF processing regression check.", {
      font,
    });
  const bytes = await doc.save();
  const sample = lisaSample(false);
  const raw = { ...sample.illustration, ledger: [] };
  delete raw.metadata.sourcePages;
  let converted = 0;
  const ai = {
    toMarkdown: async () => {
      converted++;
      return { format: "markdown", data: sample.pages[0].text };
    },
    run: async () => ({
      choices: [
        { message: { content: JSON.stringify(raw) }, finish_reason: "stop" },
      ],
    }),
  };
  const originalTimer = global.setTimeout;
  try {
    global.setTimeout = () => {
      throw new Error("Unexpected PDF processing timer");
    };
    const result = await parsePDF(bytes, ai);
    assert.equal(converted, 1);
    assert.equal(result.pages[0].pageNumber, 1);
    assert.equal(result.illustration.extractionComplete, false);
  } finally {
    global.setTimeout = originalTimer;
  }
});

test("120-page text PDFs use one conversion and preserve every source page", async () => {
  const { PDFDocument } = require("pdf-lib");
  const { extractPDFPages } = require("../workers/lisa/parse.ts");
  const pdf = await PDFDocument.create();
  for (let i = 0; i < 120; i++) pdf.addPage();
  const bytes = await pdf.save();
  let conversions = 0;
  const pages = await extractPDFPages(pdf, bytes, {
    toMarkdown: async (file, options) => {
      conversions++;
      assert.equal(file.blob.size, bytes.length);
      assert.equal(options.conversionOptions.pdf.images.convert, false);
      return {
        format: "markdown",
        data: Array.from(
          { length: 120 },
          (_, i) =>
            `### Page ${i + 1}\nOriginal page ${i + 1}: disclosed policy terms and ledger information for source verification.`,
        ).join("\n"),
      };
    },
    run: async () => {
      throw new Error("Text PDFs must not invoke vision");
    },
  });
  assert.equal(conversions, 1);
  assert.equal(pages.length, 120);
  assert.deepEqual(
    pages.map((p) => p.pageNumber),
    Array.from({ length: 120 }, (_, i) => i + 1),
  );
  assert.match(pages[119].text, /Original page 120/);
});

test("ambiguous PDF page markers fail closed instead of fabricating citations", () => {
  const { splitConvertedPages } = require("../workers/lisa/parse.ts");
  assert.deepEqual(
    splitConvertedPages("### Page 1\r\nfirst\r\n### Page 2\r\nsecond", 2),
    ["first", "second"],
  );
  for (const text of [
    "unpaginated document",
    "### Page 1\none\n### Page 1\nduplicate",
    "### Page 2\ntwo\n### Page 1\none",
    "### Page 1\none",
  ]) {
    assert.throws(
      () => splitConvertedPages(text, 2),
      /reliable page boundaries/,
    );
  }
});

test("scan fallback has a document-wide request budget, including image-heavy PDFs", async () => {
  const { PDFDocument, PDFName } = require("pdf-lib");
  const {
    extractPDFPages,
    MAX_VISION_PAGES,
  } = require("../workers/lisa/parse.ts");
  const pdf = await PDFDocument.create();
  const image = pdf.context.register(
    pdf.context.stream(new Uint8Array([255, 216, 255, 217]), {
      Type: "XObject",
      Subtype: "Image",
      Width: 600,
      Height: 800,
      Filter: "DCTDecode",
    }),
  );
  for (let i = 0; i < 120; i++) {
    const page = pdf.addPage();
    page.node.set(
      PDFName.of("Resources"),
      pdf.context.obj({ XObject: { Scan: image, SecondScan: image } }),
    );
  }
  let calls = 0;
  const pages = await extractPDFPages(pdf, await pdf.save(), {
    toMarkdown: async () => ({
      format: "markdown",
      data: Array.from({ length: 120 }, (_, i) => `### Page ${i + 1}\n`).join(
        "\n",
      ),
    }),
    run: async () => {
      calls++;
      return {
        choices: [
          {
            message: {
              content:
                "Transcribed source text from a fictional scan for verifying the bounded vision request budget.",
            },
            finish_reason: "stop",
          },
        ],
      };
    },
  });
  assert.equal(calls, MAX_VISION_PAGES);
  assert.equal(
    pages.filter((p) => p.method === "vision").length,
    MAX_VISION_PAGES,
  );
  assert.equal(
    pages.filter((p) => p.method === "unreadable").length,
    120 - MAX_VISION_PAGES,
  );
});
