export { PersonalApplication, type PersonalApplicationOptions } from './application.js'
export { PersonalStorage, publicSettings, defaultSettings, type StoredPersonalSettings } from './storage.js'
export { DshEmailAccountClient, SCHOLAR_SENDER, type PersonalMailbox, type AuthorizedAccount } from './gmail.js'
export { PersonalPaperAnalyzer, PublicMetadataClient, parsePaperAnalysisJson, assertEvidenceClaims } from './analysis.js'
export {
  normalizeAuthorName, authorNameSignatures, generateAuthorAliases, parseAuthorBook,
  matchAuthor, discoverScholarAuthor, classifyScholarSubject, parseScholarMessage,
  inertMailText, scholarAuthorsFromByline, MAX_MAIL_BYTES, MAX_HTML_NODES,
  type AuthorBook, type ScholarMail, type ScholarCandidate, type SubjectDecision,
} from './filter.js'
