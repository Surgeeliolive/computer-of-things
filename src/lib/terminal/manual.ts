// Built-in documentation: `help`, `man <cmd>` and `<cmd> --help`.
import { color } from './ansi'

interface ManEntry {
  summary: string
  synopsis: string
  description: string
  options?: [string, string][]
  examples?: string[]
}

export const MANUAL: Record<string, ManEntry> = {
  ls: {
    summary: 'list directory contents',
    synopsis: 'ls [OPTION]... [FILE]...',
    description: 'List information about the FILEs (the current directory by default). Names starting with a dot are hidden unless you ask for them.',
    options: [
      ['-a, --all', 'do not ignore entries starting with . (shows hidden files, plus . and ..)'],
      ['-A, --almost-all', 'like -a, but without . and ..'],
      ['-l', 'use a long listing format: permissions, owner, size, date'],
      ['-h, --human-readable', 'with -l, print sizes like 1K 234M 2G'],
      ['-R, --recursive', 'list subdirectories recursively'],
      ['-t', 'sort by modification time, newest first'],
      ['-r, --reverse', 'reverse order while sorting'],
      ['-F, --classify', 'append / to directories and * to executables'],
    ],
    examples: ['ls -la ~/documents', 'ls -lh /var/log'],
  },
  cd: {
    summary: 'change the shell working directory',
    synopsis: 'cd [DIR]',
    description: 'Change the current directory to DIR. With no DIR, go to your home directory. "cd -" returns to the previous directory, "cd .." goes up one level.',
    examples: ['cd ~/notes', 'cd ..', 'cd -'],
  },
  pwd: {
    summary: 'print name of current/working directory',
    synopsis: 'pwd',
    description: 'Print the full path of the directory you are in.',
  },
  cat: {
    summary: 'concatenate files and print on the standard output',
    synopsis: 'cat [OPTION]... [FILE]...',
    description: 'Print the contents of each FILE. With no FILE, read standard input (for example from a pipe).',
    options: [
      ['-n, --number', 'number all output lines'],
      ['-b', 'number non-empty output lines'],
      ['-E', 'display $ at end of each line'],
    ],
    examples: ['cat flag1.txt', 'cat -n notes/todo.txt'],
  },
  grep: {
    summary: 'print lines that match patterns',
    synopsis: 'grep [OPTION]... PATTERN [FILE]...',
    description: 'Search each FILE (or standard input) for lines containing a match for PATTERN, a regular expression.',
    options: [
      ['-i', 'ignore case distinctions'],
      ['-n', 'prefix each line with its line number'],
      ['-v', 'select non-matching lines'],
      ['-c', 'print only a count of matching lines'],
      ['-o', 'print only the matched parts of each line'],
      ['-r, -R', 'search directories recursively'],
      ['-l', 'print only names of files with matches'],
      ['-w', 'match whole words only'],
      ['-E', 'PATTERN is an extended regular expression (+ ? | () {} work unescaped)'],
      ['-F', 'PATTERN is a plain string, not a regex'],
    ],
    examples: ['grep -n error /var/log/syslog', 'grep -ri "password" ~', 'cat file.txt | grep -c THM'],
  },
  find: {
    summary: 'search for files in a directory hierarchy',
    synopsis: 'find [PATH...] [EXPRESSION]',
    description: 'Walk each PATH (default: the current directory) and print every file that matches all tests.',
    options: [
      ['-name PATTERN', 'base name matches shell PATTERN (quote it: "*.txt")'],
      ['-iname PATTERN', 'like -name, but case-insensitive'],
      ['-type f|d', 'regular files (f) or directories (d)'],
      ['-maxdepth N', 'descend at most N levels'],
      ['-empty', 'empty files and directories'],
      ['-user NAME', 'owned by NAME'],
      ['! / -not', 'negate the next test'],
    ],
    examples: ['find ~ -name "*.txt"', 'find / -type f -name "*flag*" 2>/dev/null'],
  },
  head: {
    summary: 'output the first part of files',
    synopsis: 'head [-n NUM] [FILE]...',
    description: 'Print the first 10 lines of each FILE (or NUM lines with -n).',
    options: [['-n NUM', 'print the first NUM lines (with -NUM, all but the last NUM)']],
    examples: ['head -n 3 /etc/passwd'],
  },
  tail: {
    summary: 'output the last part of files',
    synopsis: 'tail [-n NUM] [FILE]...',
    description: 'Print the last 10 lines of each FILE (or NUM lines with -n). Log files grow at the bottom, so tail shows the newest entries.',
    options: [['-n NUM', 'print the last NUM lines; -n +NUM starts at line NUM']],
    examples: ['tail -n 5 /var/log/syslog'],
  },
  wc: {
    summary: 'print newline, word, and byte counts',
    synopsis: 'wc [OPTION]... [FILE]...',
    description: 'Count lines, words and bytes in each FILE or standard input.',
    options: [
      ['-l', 'count lines'],
      ['-w', 'count words'],
      ['-c', 'count bytes'],
      ['-m', 'count characters'],
    ],
    examples: ['wc -l /var/log/syslog', 'ls | wc -l'],
  },
  echo: {
    summary: 'display a line of text',
    synopsis: 'echo [-n] [-e] [STRING]...',
    description: 'Print the STRINGs separated by spaces. Combine with > to write a file, or >> to append to one.',
    options: [
      ['-n', 'do not print the trailing newline'],
      ['-e', 'interpret backslash escapes such as \\n and \\t'],
    ],
    examples: ['echo "hello" > note.txt', 'echo $HOME'],
  },
  touch: { summary: 'create empty files or update timestamps', synopsis: 'touch FILE...', description: 'Create each FILE if it does not exist; otherwise update its modification time.' },
  mkdir: {
    summary: 'make directories',
    synopsis: 'mkdir [-p] DIRECTORY...',
    description: 'Create each DIRECTORY.',
    options: [['-p, --parents', 'make parent directories as needed; no error if existing']],
  },
  rm: {
    summary: 'remove files or directories',
    synopsis: 'rm [OPTION]... FILE...',
    description: 'Remove each FILE. There is no recycle bin on Linux: removed files are gone.',
    options: [
      ['-r, -R', 'remove directories and their contents recursively'],
      ['-f', 'ignore nonexistent files, never prompt'],
      ['-v', 'explain what is being done'],
    ],
  },
  cp: {
    summary: 'copy files and directories',
    synopsis: 'cp [-r] SOURCE... DEST',
    description: 'Copy SOURCE to DEST, or multiple SOURCEs into the directory DEST.',
    options: [['-r, -R', 'copy directories recursively']],
  },
  mv: { summary: 'move (rename) files', synopsis: 'mv SOURCE... DEST', description: 'Rename SOURCE to DEST, or move SOURCEs into the directory DEST.' },
  chmod: {
    summary: 'change file mode bits',
    synopsis: 'chmod MODE FILE...',
    description: 'Change the permissions of each FILE you own. MODE is symbolic (u+x, go-w, a=r) or octal (755, 644).',
    examples: ['chmod +x script.sh', 'chmod 600 secret.txt'],
  },
  file: { summary: 'determine file type', synopsis: 'file FILE...', description: 'Guess what kind of data each FILE holds by looking at its contents, not its name.' },
  tree: {
    summary: 'list contents of directories in a tree-like format',
    synopsis: 'tree [-a] [-d] [-L LEVEL] [DIRECTORY]...',
    description: 'Draw the directory structure.',
    options: [
      ['-a', 'include hidden files'],
      ['-d', 'list directories only'],
      ['-L LEVEL', 'descend only LEVEL directories deep'],
    ],
  },
  whoami: { summary: 'print effective user name', synopsis: 'whoami', description: 'Print the user name you are logged in as.' },
  id: { summary: 'print real and effective user and group IDs', synopsis: 'id', description: 'Print your user ID (uid), group ID (gid) and group memberships.' },
  hostname: { summary: 'show the system host name', synopsis: 'hostname [-I]', description: 'Print the name of this machine. With -I, print its IP address.' },
  uname: {
    summary: 'print system information',
    synopsis: 'uname [-a] [-r] [-n] [-m]',
    description: 'Print the kernel name (Linux), or more details with options.',
    options: [
      ['-a', 'print all information'],
      ['-r', 'kernel release'],
      ['-n', 'network node host name'],
      ['-m', 'machine hardware name (x86_64)'],
    ],
  },
  history: { summary: 'show command history', synopsis: 'history [N] | history -c', description: 'List the commands you have typed. Press ↑ and ↓ at the prompt to recall them.' },
  free: { summary: 'display amount of free and used memory', synopsis: 'free [-h]', description: 'Show RAM and swap usage. -h prints human-readable sizes.' },
  lscpu: { summary: 'display information about the CPU architecture', synopsis: 'lscpu', description: 'Show the processor model, cores, threads and caches.' },
  df: { summary: 'report file system disk space usage', synopsis: 'df [-h]', description: 'Show how full each storage device is. -h prints human-readable sizes.' },
  ps: { summary: 'report a snapshot of the current processes', synopsis: 'ps [aux]', description: 'List running programs (processes). "ps aux" shows every process on the system.' },
  python3: {
    summary: 'an interpreter for the Python programming language (sandboxed)',
    synopsis: 'python3 [-c command | file] [arg]...',
    description: 'Run a Python program. With no arguments, start the interactive interpreter (>>>); leave it with exit() or Ctrl+D. This sandbox runs a teaching subset of Python 3 entirely inside the app.',
    options: [
      ['-c CODE', 'run the program passed in as a string'],
      ['-V, --version', 'print the Python version'],
    ],
    examples: ['python3 scripts/hello.py', 'python3 -c "print(2**10)"', 'echo "print(1+1)" | python3'],
  },
  ping: {
    summary: 'send ICMP ECHO_REQUEST to network hosts',
    synopsis: 'ping [-c COUNT] HOST',
    description: 'Check whether HOST is reachable and how long a round trip takes. The real ping runs until Ctrl+C; here it sends 4 packets unless you pass -c.',
    options: [['-c COUNT', 'stop after sending COUNT packets']],
    examples: ['ping -c 2 10.10.13.37'],
  },
  nmap: {
    summary: 'network exploration tool and security / port scanner',
    synopsis: 'nmap [OPTIONS] TARGET...',
    description: 'Discover which hosts are up and which TCP ports are open on them. Only scan machines you have permission to scan; in this lab, that is every machine on 10.10.13.0/24.',
    options: [
      ['-sV', 'probe open ports to identify service and version'],
      ['-sC', 'run the default safe scripts'],
      ['-p PORTS', 'scan only these ports (e.g. -p22,80 or -p1-1000; -p- for all)'],
      ['-sn', 'ping scan only: find live hosts, no port scan'],
      ['-Pn', 'skip host discovery; treat hosts as up'],
      ['-F', 'fast mode: fewer ports'],
    ],
    examples: ['nmap 10.10.13.37', 'nmap -sV -p22,80 10.10.13.37', 'nmap -sn 10.10.13.0/24'],
  },
  curl: {
    summary: 'transfer a URL',
    synopsis: 'curl [OPTIONS] URL',
    description: 'Fetch a URL and print the response body. A browser does the same thing, then draws the HTML.',
    options: [
      ['-i', 'include the HTTP response headers'],
      ['-I', 'fetch the headers only (HEAD request)'],
      ['-L', 'follow redirects (3xx + Location header)'],
      ['-v', 'verbose: show the request and response exchange'],
      ['-o FILE', 'save the body to FILE'],
      ['-s', 'silent mode'],
      ['-X METHOD', 'use a different HTTP method'],
    ],
    examples: ['curl http://10.10.13.37/', 'curl -i http://10.10.13.37/robots.txt'],
  },
  wget: {
    summary: 'the non-interactive network downloader',
    synopsis: 'wget [-q] [-O FILE] URL',
    description: 'Download URL into a file named after it. Use -O- to print to the terminal instead.',
  },
  ssh: {
    summary: 'OpenSSH remote login client',
    synopsis: 'ssh [-p PORT] [USER@]HOST [COMMAND]',
    description:
      'Log in to HOST as USER over an encrypted connection. The first time you connect, ssh shows the server\'s key fingerprint and asks you to confirm it (type yes). Passwords are not shown while you type them; that is normal. Type exit to log out.',
    options: [
      ['-p PORT', 'connect to PORT instead of 22'],
      ['-l USER', 'log in as USER'],
    ],
    examples: ['ssh guest@10.10.13.37', 'ssh guest@10.10.13.37 cat flag.txt'],
  },
  ifconfig: { summary: 'configure a network interface', synopsis: 'ifconfig', description: 'Show your network interfaces and IP addresses (eth0 is the network card, lo is loopback).' },
  ip: {
    summary: 'show routing, network devices, interfaces',
    synopsis: 'ip { addr | route | link | neigh }',
    description: 'Modern replacement for ifconfig and route.',
    examples: ['ip a', 'ip route'],
  },
  nc: { summary: 'arbitrary TCP and UDP connections and listens', synopsis: 'nc [-zv] HOST PORT[-PORT]', description: 'Netcat. With -z it only checks whether ports are open; -v reports each result.' },
  host: { summary: 'DNS lookup utility', synopsis: 'host NAME', description: 'Translate a host name into an IP address (or back).' },
  nslookup: { summary: 'query Internet name servers', synopsis: 'nslookup NAME', description: 'Ask the DNS server which address NAME has.' },
  base64: {
    summary: 'base64 encode/decode data',
    synopsis: 'base64 [-d] [FILE]',
    description: 'Encode data as printable base64 text, or decode it with -d. Base64 is an encoding, not encryption: anyone can reverse it.',
    options: [
      ['-d, --decode', 'decode data'],
      ['-w COLS', 'wrap encoded lines after COLS characters (0 = never)'],
    ],
    examples: ['echo -n "hello" | base64', 'echo aGVsbG8= | base64 -d'],
  },
  sort: { summary: 'sort lines of text files', synopsis: 'sort [-r] [-n] [-u] [FILE]...', description: 'Sort lines alphabetically. -n sorts numerically, -r reverses, -u removes duplicates.' },
  uniq: { summary: 'report or omit repeated lines', synopsis: 'uniq [-c] [-d] [FILE]', description: 'Collapse adjacent duplicate lines (sort first!). -c prefixes counts, -d shows only duplicates.' },
  cut: {
    summary: 'remove sections from each line of files',
    synopsis: 'cut -d DELIM -f LIST [FILE]...',
    description: 'Print selected fields (columns) of each line.',
    examples: ["cut -d ':' -f 1 /etc/passwd"],
  },
  tr: {
    summary: 'translate or delete characters',
    synopsis: 'tr [-d] SET1 [SET2]',
    description: 'Replace characters from SET1 with the matching ones in SET2, reading standard input.',
    examples: ["echo hello | tr 'a-z' 'A-Z'", "echo uryyb | tr 'A-Za-z' 'N-ZA-Mn-za-m'   # ROT13"],
  },
  xxd: { summary: 'make a hex dump or do the reverse', synopsis: 'xxd [-p] [-r] [FILE]', description: 'Show the bytes of a file in hexadecimal. -p prints plain hex, -r -p converts hex back to bytes.' },
  strings: { summary: 'print the sequences of printable characters in files', synopsis: 'strings [-n MIN] FILE...', description: 'Find readable text inside binary data.' },
  md5sum: { summary: 'compute MD5 message digest', synopsis: 'md5sum [FILE]...', description: 'Print a 128-bit fingerprint of each FILE. Any change to the file changes the hash.' },
  sha256sum: { summary: 'compute SHA256 message digest', synopsis: 'sha256sum [FILE]...', description: 'Print a 256-bit fingerprint of each FILE.' },
  man: { summary: 'an interface to the system reference manuals', synopsis: 'man COMMAND', description: 'Show the manual page for COMMAND.' },
  help: { summary: 'list the commands available in this lab', synopsis: 'help', description: 'Print every command this simulated machine understands.' },
  clear: { summary: 'clear the terminal screen', synopsis: 'clear', description: 'Clear the screen (Ctrl+L does the same).' },
  exit: { summary: 'exit the shell', synopsis: 'exit [N]', description: 'Log out. Inside an SSH session this returns you to your own machine.' },
  sudo: { summary: 'execute a command as another user', synopsis: 'sudo COMMAND', description: 'Run COMMAND as root, if you are allowed to. In this lab you are not.' },
}

MANUAL.python = MANUAL.python3
MANUAL.sha1sum = MANUAL.md5sum
MANUAL.netcat = MANUAL.nc
MANUAL.logout = MANUAL.exit

export function manPage(name: string): string | null {
  const e = MANUAL[name]
  if (!e) return null
  const title = `${name.toUpperCase()}(1)`
  const middle = 'User Commands'
  const width = 78
  const gap = Math.max(1, Math.floor((width - title.length * 2 - middle.length) / 2))
  const wrap = (text: string, indent: number) => {
    const words = text.split(' ')
    const lines: string[] = []
    let line = ''
    for (const w of words) {
      if ((line + ' ' + w).trim().length > width - indent) {
        lines.push(line)
        line = w
      } else line = line ? `${line} ${w}` : w
    }
    if (line) lines.push(line)
    return lines.map((l) => ' '.repeat(indent) + l).join('\n')
  }
  const parts = [
    `${title}${' '.repeat(gap)}${middle}${' '.repeat(gap)}${title}`,
    '',
    color.bold('NAME'),
    `       ${name} - ${e.summary}`,
    '',
    color.bold('SYNOPSIS'),
    `       ${e.synopsis}`,
    '',
    color.bold('DESCRIPTION'),
    wrap(e.description, 7),
  ]
  if (e.options?.length) {
    parts.push('')
    for (const [flag, text] of e.options) parts.push(`       ${color.bold(flag)}`, wrap(text, 14), '')
    parts.pop()
  }
  if (e.examples?.length) parts.push('', color.bold('EXAMPLES'), ...e.examples.map((x) => `       ${x}`))
  parts.push('', `Computer of Things lab${' '.repeat(width - 22 - title.length)}${title}`, '')
  return parts.join('\n')
}

export function usageText(name: string): string {
  const e = MANUAL[name]
  if (!e) return ''
  const lines = [`Usage: ${e.synopsis}`, e.description, '']
  for (const [flag, text] of e.options ?? []) lines.push(`  ${flag.padEnd(22)} ${text}`)
  if (e.examples?.length) lines.push('', 'Examples:', ...e.examples.map((x) => `  ${x}`))
  return lines.join('\n') + '\n'
}

export function helpText(): string {
  const group = (title: string, names: string) => `  ${color.boldCyan(title.padEnd(14))}${names}`
  return [
    color.bold('Commands available on this lab machine:'),
    '',
    group('Files', 'ls  cd  pwd  cat  less  head  tail  touch  mkdir  rm  cp  mv  chmod  file  find  tree'),
    group('Text & data', 'echo  printf  grep  wc  sort  uniq  cut  tr  rev  base64  xxd  strings  md5sum  sha256sum'),
    group('System', 'whoami  id  hostname  uname  date  uptime  free  df  lscpu  ps  env  export  history  clear'),
    group('Network', 'ifconfig  ip  ping  nmap  curl  wget  nc  host  nslookup  ssh'),
    group('Programming', 'python3   (python3 file.py · python3 -c "code" · python3 alone for >>>)'),
    '',
    `  ${color.gray('Tab')} completes names · ${color.gray('↑/↓')} recall history · ${color.gray('Ctrl+C')} cancels · ${color.gray('Ctrl+L')} clears`,
    `  ${color.gray('man <command>')} explains a command · ${color.gray('<command> --help')} lists its options`,
    `  Pipes ${color.gray('|')}, redirects ${color.gray('> >> < 2>/dev/null')} and ${color.gray('&& || ;')} work like in bash.`,
    '',
  ].join('\n')
}
