// The open syllabuses the roadmaps are modelled on. Only topics and order are taken from them: every
// lesson, question and lab is written for this app, and none of these organisations endorses it.

export interface Source {
  /** Short name shown on the roadmap. */
  label: string
  title: string
  url: string
}

const OU = 'https://www.open.ac.uk/courses/modules'
const OU_DEGREE = 'https://www.open.ac.uk/courses/computing-it/degrees/bsc-computing-it-q62/'
const OPENLEARN = 'https://www.open.edu/openlearn'
const OCW = 'https://ocw.mit.edu/courses'
const NICE = 'https://niccs.cisa.gov/tools/nice-framework/work-role'

export const SOURCES = {
  // Free courses. The introductions follow these.
  'ol-computing-it': { label: 'OpenLearn: Computing and IT', title: 'Introducing computing and IT', url: `${OPENLEARN}/digital-computing/introducing-computing-and-it/content-section-0` },
  'ol-computers': {
    label: 'OpenLearn: Computers',
    title: 'An introduction to computers and computer systems',
    url: `${OPENLEARN}/digital-computing/an-introduction-computers-and-computer-systems/content-section-overview`,
  },
  'ol-coding': { label: 'OpenLearn: Simple coding', title: 'Simple coding', url: `${OPENLEARN}/digital-computing/simple-coding/content-section-0` },
  'ol-cyber': {
    label: 'OpenLearn: Cyber security',
    title: 'Introduction to cyber security: stay safe online',
    url: `${OPENLEARN}/digital-computing/introduction-cyber-security-stay-safe-online/content-section-overview`,
  },
  'ol-ioe': { label: 'OpenLearn: Internet of everything', title: 'Internet of everything', url: `${OPENLEARN}/digital-computing/internet-everything/content-section-overview` },
  'ol-webapps': {
    label: 'OpenLearn: Web applications',
    title: 'An introduction to web applications architecture',
    url: `${OPENLEARN}/science-maths-technology/an-introduction-web-applications-architecture/content-section-0`,
  },

  // Degree modules. The rooms after the introduction follow these. TM358, TM359 and TM470 are listed on the degree page.
  'ou-tm110': { label: 'OU TM110', title: 'Computing fundamentals 1: concepts and Python programming', url: `${OU}/tm110/` },
  'ou-tm112': { label: 'OU TM112', title: 'Introduction to Computing and IT 2', url: `${OU}/tm112/` },
  'ou-m250': { label: 'OU M250', title: 'Object-oriented Java programming', url: `${OU}/m250/` },
  'ou-m269': { label: 'OU M269', title: 'Algorithms, data structures and computability', url: `${OU}/m269/` },
  'ou-tm257': { label: 'OU TM257', title: 'Cisco networking (CCNA) part 1', url: `${OU}/tm257/` },
  'ou-tm352': { label: 'OU TM352', title: 'Web, mobile and cloud technologies', url: `${OU}/tm352/` },
  'ou-tm354': { label: 'OU TM354', title: 'Software engineering', url: `${OU}/tm354/` },
  'ou-tm355': { label: 'OU TM355', title: 'Communications technology', url: `${OU}/tm355/` },
  'ou-tm357': { label: 'OU TM357', title: 'Cisco networking (CCNA) part 2', url: `${OU}/tm357/` },
  'ou-tm358': { label: 'OU TM358', title: 'Machine learning and artificial intelligence', url: OU_DEGREE },
  'ou-tm359': { label: 'OU TM359', title: 'Systems penetration testing', url: OU_DEGREE },
  'ou-tm470': { label: 'OU TM470', title: 'The computing and IT project', url: OU_DEGREE },

  // Computer & Communications Engineering
  'ocw-6002': { label: 'MIT 6.002', title: 'Circuits and Electronics', url: `${OCW}/6-002-circuits-and-electronics-spring-2007/` },
  'ocw-6003': { label: 'MIT 6.003', title: 'Signals and Systems', url: `${OCW}/6-003-signals-and-systems-fall-2011/` },
  'ocw-6004': { label: 'MIT 6.004', title: 'Computation Structures', url: `${OCW}/6-004-computation-structures-spring-2017/` },
  'ocw-602': { label: 'MIT 6.02', title: 'Introduction to EECS II: Digital Communication Systems', url: `${OCW}/6-02-introduction-to-eecs-ii-digital-communication-systems-fall-2012/` },
  nand2tetris: { label: 'Nand2Tetris', title: 'From Nand to Tetris: building a modern computer from first principles', url: 'https://www.nand2tetris.org/course' },
  'owasp-iot': { label: 'OWASP IoT', title: 'OWASP Internet of Things project', url: 'https://owasp.org/projects/internet-of-things' },
  'attack-ics': { label: 'ATT&CK for ICS', title: 'MITRE ATT&CK matrix for industrial control systems', url: 'https://attack.mitre.org/matrices/ics/' },

  // Computer Science
  ossu: { label: 'OSSU', title: 'Open Source Society University: Computer Science', url: 'https://github.com/ossu/computer-science' },
  ostep: { label: 'OSTEP', title: 'Operating Systems: Three Easy Pieces', url: 'https://pages.cs.wisc.edu/~remzi/OSTEP/' },
  'owasp-top10': { label: 'OWASP Top 10', title: 'OWASP Top 10:2025', url: 'https://top10.owasp.org/2025/' },
  'owasp-api': { label: 'OWASP API Top 10', title: 'OWASP API Security Top 10 2023', url: 'https://api-security.owasp.org/editions/2023/en/0x11-t10/' },
  'owasp-llm': { label: 'OWASP LLM Top 10', title: 'OWASP Top 10 for LLM applications', url: 'https://genai.owasp.org/llm-top-10/' },
  wsa: { label: 'Web Security Academy', title: 'PortSwigger Web Security Academy', url: 'https://portswigger.net/web-security' },

  // Information Technology
  nice: { label: 'NIST NICE', title: 'NICE Workforce Framework for Cybersecurity', url: 'https://www.nist.gov/itl/applied-cybersecurity/nice/nice-framework-resource-center' },
  'nice-support': { label: 'NICE: Technical Support', title: 'NICE work role: Technical Support', url: `${NICE}/technical-support` },
  'nice-sysadmin': { label: 'NICE: Systems Administration', title: 'NICE work role: Systems Administration', url: `${NICE}/systems-administration` },
  'nice-network': { label: 'NICE: Network Operations', title: 'NICE work role: Network Operations', url: `${NICE}/network-operations` },
  'nice-defense': { label: 'NICE: Defensive Cybersecurity', title: 'NICE work role: Defensive Cybersecurity', url: `${NICE}/defensive-cybersecurity` },
  'nice-response': { label: 'NICE: Incident Response', title: 'NICE work role: Incident Response', url: `${NICE}/incident-response` },
  'nice-vuln': { label: 'NICE: Vulnerability Analysis', title: 'NICE work role: Vulnerability Analysis', url: `${NICE}/vulnerability-analysis` },
  'nice-syssec': { label: 'NICE: Systems Security Analysis', title: 'NICE work role: Systems Security Analysis', url: `${NICE}/systems-security-analysis` },
  'nist-csf': { label: 'NIST CSF', title: 'NIST Cybersecurity Framework', url: 'https://www.nist.gov/cyberframework' },
  'nist-61': { label: 'NIST SP 800-61r3', title: 'Incident response recommendations and considerations (Rev. 3, April 2025)', url: 'https://csrc.nist.gov/pubs/sp/800/61/r3/final' },
  'nist-207': { label: 'NIST SP 800-207', title: 'Zero Trust Architecture', url: 'https://csrc.nist.gov/pubs/sp/800/207/final' },
  attack: { label: 'MITRE ATT&CK', title: 'MITRE ATT&CK Enterprise matrix', url: 'https://attack.mitre.org/matrices/enterprise/' },
} as const satisfies Record<string, Source>

export type SourceId = keyof typeof SOURCES
