export function applyGeneratedQuestionCodes<T extends { key: string; code: string }>(
  questions: T[],
  generatedCodes: ReadonlyMap<string, string>,
): T[] {
  return questions.map((question) => {
    const generated = generatedCodes.get(question.key);
    return generated && question.code.trim() === '' ? { ...question, code: generated } : question;
  });
}

export function generatedQuestionCodeMap<T extends { key: string; code: string }>(
  savedQuestions: T[],
  payloadQuestions: Array<{ code: string }>,
  serverQuestions: Array<{ code: string }>,
): Map<string, string> {
  const generated = new Map<string, string>();
  savedQuestions.forEach((question, index) => {
    const serverCode = serverQuestions[index]?.code;
    if (payloadQuestions[index]?.code.trim() === '' && question.code.trim() === '' && serverCode) {
      generated.set(question.key, serverCode);
    }
  });
  return generated;
}
