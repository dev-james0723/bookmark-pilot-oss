import { describe, expect, it } from 'vitest';
import { enforceAnswer, retrievalAnswer } from '../../lib/agent-x/answer-policy';
import { modelOutputSchema, type Evidence } from '../../lib/agent-x/contracts';

const evidence: Evidence = { evidenceId: 'design', bookmarkId: 'saved-design', title: 'Design resources',
  sourceUrl: 'https://x.com/i/status/1', excerpt: 'Website inspiration: https://t.co/saved. Motion design step by step.',
  whyRelevant: 'Keyword match', coverage: 'source', origin: 'library' };
const ledger = new Map([[evidence.evidenceId, evidence]]);
function answer(text: string, evidenceIds = ['design']) { return enforceAnswer(modelOutputSchema.parse({ claims: [{ text, evidenceIds }] }), ledger); }
describe('Authoritative source cards for model-copied links', () => {
  it('keeps a useful cited claim while removing a verbatim saved URL', () => {
    const result = answer('用收藏嘅 website inspiration 建立方向 (https://t.co/saved).');
    expect(result.answer).toContain('建立方向'); expect(result.answer).toContain('（見收藏來源）');
    expect(result.answer).not.toContain('https://'); expect(result.evidence).toEqual([evidence]);
  });
  it('converts a grounded Markdown link into plain text and a source-card cue', () => {
    expect(answer('參考 [saved item](https://x.com/i/status/1)').answer).toContain('saved item（見收藏來源）');
  });
  it.each(['https://evil.example', '[click](https://evil.example)', 'javascript:alert(1)', '[click](data:text/html,test)'])('rejects invented or executable links: %s', text => {
    expect(() => answer(text)).toThrow('MODEL_LINK_NOT_ALLOWED');
  });
  it('does not borrow URLs from evidence the claim did not cite', () => {
    const other: Evidence = { ...evidence, evidenceId: 'other', excerpt: 'A different source.', sourceUrl: undefined };
    const result = modelOutputSchema.parse({ claims: [{ text: 'See https://t.co/saved', evidenceIds: ['other'] }] });
    expect(() => enforceAnswer(result, new Map([...ledger, ['other', other]]))).toThrow('MODEL_LINK_NOT_ALLOWED');
  });
  it('still rejects evidence IDs not retrieved in this run', () => { expect(() => answer('Claim', ['invented'])).toThrow('EVIDENCE_NOT_RETRIEVED'); });
  it('labels a rejected cloud answer accurately instead of claiming no reasoning happened', () => {
    expect(retrievalAnswer([evidence], 'en', true)).toContain('cloud answer did not pass validation');
    expect(retrievalAnswer([evidence], 'zh-Hant', true)).toContain('雲端回覆未通過驗證');
    expect(retrievalAnswer([evidence], 'en')).toContain('cloud reasoning did not run');
  });
});
