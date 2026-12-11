
import {
  abstain,
  GenerationError,
  wire,
  type AnswerResult,
  type Evidence,
  type Citation,
  type ValidationReason,
} from "./answer.types.js";

const invalid = (reason: ValidationReason): never => {
  throw new GenerationError(
    "INVALID_GENERATION",
    reason,
  );
};

const words = (value: string) =>
  (
    value
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? []
  ).join(" ");

const contains = (
  text: string,
  key: string,
) => {
  const normalized = words(key);

  return (
    !!normalized &&
    ` ${words(text)} `.includes(
      ` ${normalized} `,
    )
  );
};

const numbers = (value: string) =>
  (
    value.match(/[-+]?\d+(?:[.,]\d+)*/g) ?? []
  ).map((number) =>
    /^[-+]?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(
      number,
    )
      ? number.replace(/,/g, "")
      : number,
  );

const tableRows = (content: string) =>
  content
    .split("\n")
    .slice(1)
    .map((line) => {
      const [key, ...cells] = line.split("|");

      return {
        key: key.trim(),
        cells,
        content: line,
      };
    })
    .filter(
      (row) => row.key && row.cells.length,
    );

function tableSupport(
  content: string,
  question: string,
  claim: string,
  hasNumbers: boolean,
): string[] {
  const rows = tableRows(content);

  const asked = rows.filter((row) =>
    contains(question, row.key),
  );

  const named = rows.filter((row) =>
    contains(claim, row.key),
  );

  if (asked.length) {
    if (
      named.some((row) => !asked.includes(row))
    ) {
      return invalid("TABLE_ROW_MISMATCH");
    }

    const selected = named.length
      ? named
      : asked;

    if (
      hasNumbers &&
      selected.length !== 1
    ) {
      return invalid("TABLE_ROW_MISMATCH");
    }

    return selected.map(
      (row) => row.content,
    );
  }

  if (hasNumbers) {
    if (named.length !== 1) {
      return invalid("TABLE_ROW_MISMATCH");
    }

    return [named[0].content];
  }

  return [content];
}

export function validateAnswer(
  raw: unknown,
  evidence: Evidence,
  _maxOutput: number,
  question: string,
): AnswerResult {
  const parsed = wire.safeParse(raw);

  if (!parsed.success) {
    return invalid("INVALID_RESPONSE_SCHEMA");
  }

  if (
    Buffer.byteLength(
      JSON.stringify(parsed.data),
      "utf8",
    ) > 65536
  ) {
    throw new GenerationError("OUTPUT_LIMIT");
  }

  const { status, claims } = parsed.data;

  if (status === "INSUFFICIENT_EVIDENCE") {
    return claims.length === 0
      ? abstain()
      : invalid("INVALID_ABSTENTION");
  }

  if (!claims.length) {
    return invalid("EMPTY_ANSWER");
  }

  const available = new Map(
    evidence.map((row) => [
      row.label,
      row,
    ]),
  );

  const citations = new Map<
    string,
    Citation
  >();

  const lines: string[] = [];

  for (const claim of claims) {
    const prose = claim.text
      .trim()
      .replace(/\s+/gu, " ");

    if (
      !prose ||
      !/[\p{L}\p{N}]/u.test(prose)
    ) {
      return invalid("EMPTY_ANSWER");
    }

    // Citation labels belong in sources,
    // never inside model-generated prose.
    if (
      /[\[\]]|\bS\d+\b/iu.test(prose)
    ) {
      return invalid("MALFORMED_CITATION");
    }

    const labels = [
      ...new Set(claim.sources),
    ];

    if (!labels.length) {
      return invalid("MISSING_CITATION");
    }

    const claimedNumbers = numbers(prose);
    const support: string[] = [];

    for (const label of labels) {
      const row = available.get(label);

      if (!row) {
        return invalid("UNKNOWN_CITATION");
      }

      if (row.type === "TABLE") {
        support.push(
          ...tableSupport(
            row.content,
            question,
            prose,
            claimedNumbers.length > 0,
          ),
        );
      } else {
        support.push(row.content);
      }

      if (!citations.has(label)) {
        const {
          chunkId,
          documentId,
          documentName,
          pageStart,
          pageEnd,
          type,
          chunkIndex,
        } = row;

        citations.set(label, {
          label,
          chunkId,
          documentId,
          documentName,
          pageStart,
          pageEnd,
          type,
          chunkIndex,
        });
      }
    }

    const allowedNumbers = new Set(
      support.flatMap(numbers),
    );

    if (
      claimedNumbers.some(
        (number) =>
          !allowedNumbers.has(number),
      )
    ) {
      return invalid(
        "UNSUPPORTED_NUMERIC_VALUE",
      );
    }

    const references = labels
      .map((label) => `[${label}]`)
      .join(" ");

    const text = prose.replace(
      /^(?:[-*•]\s+|\d+[.)]\s+)/,
      "",
    );

    lines.push(
      `${text} ${references}`,
    );
  }

  if (!citations.size) {
    return invalid("NO_CITATIONS");
  }

  const answer =
    lines.length === 1
      ? lines[0]
      : lines
          .map((line) => `- ${line}`)
          .join("\n");

  return {
    status: "ANSWERED",
    answer,
    citations: [...citations.values()],
    sources: evidence.map(
      ({ chunkId, documentId }) => ({
        chunkId,
        documentId,
      }),
    ),
  };
}
