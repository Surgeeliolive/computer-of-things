import { describe, expect, it } from 'vitest'
import room01 from '../../data/majors/phase0/room-01.json'
import type { LabSpec } from '../../types/content'
import { stripAnsi } from './ansi'
import { Shell } from './shell'

const lab = room01.lab as unknown as LabSpec

function setup() {
  const shell = new Shell(lab)
  const run = (line: string) => {
    const r = shell.submit(line)
    return stripAnsi(r.chunks.map((c) => c.text).join(''))
  }
  return { shell, run }
}

/** A terminal in a lab of its own, with some DNS records and a few files. */
function admin() {
  const shell = new Shell({
    hostname: 'admin-pc',
    user: 'student',
    home: '/home/student',
    filesystem: { home: { student: { 'a.csv': 'b,10\na,9\nc,100\n', 'app.log': 'one\ntwo\nERROR disk full\nthree\nfour\n', 'old.log': 'x\n', 'big.iso': 'x' } } },
    sizes: { '/home/student/big.iso': 3_000_000 },
    ages: { '/home/student/old.log': 40, '/home/student/app.log': 2 },
    network: {
      localIp: '10.0.0.5',
      gateway: '10.0.0.1',
      hosts: [
        { ip: '10.0.9.7', hostname: 'web-01', os: 'Linux', latencyMs: 9, ports: [], hops: ['10.0.5.1'] },
        { ip: '10.0.0.20', hostname: 'desk', os: 'Windows 11', ports: [] },
      ],
      dns: { 'shop.example': { A: ['10.0.9.7'], MX: ['10 mail.shop.example.'] }, 'www.shop.example': { CNAME: ['shop.example.'] } },
    },
  } as unknown as LabSpec)
  return (line: string) => stripAnsi(shell.submit(line).chunks.map((c) => c.text).join(''))
}

describe('admin tools', () => {
  it('dig follows the chain, knows who is in charge of a zone and keeps each lifetime', () => {
    const shell = new Shell({
      hostname: 'pc',
      user: 'student',
      home: '/home/student',
      filesystem: { home: { student: {} } },
      network: {
        localIp: '10.0.0.5',
        gateway: '10.0.0.1',
        hosts: [
          { ip: '10.0.0.53', hostname: 'ns1.shop.example', os: 'Linux', ports: [{ port: 53, proto: 'tcp', service: 'domain' }] },
          { ip: '10.0.0.66', hostname: 'fake.example', os: 'Linux', ports: [{ port: 53, proto: 'tcp', service: 'domain' }], dns: { 'shop.example': { A: ['6.6.6.6'] } } },
        ],
        dns: {
          'shop.example': { NS: ['ns1.shop.example.'], A: ['10.0.9.7'], TTL: ['3600'], RRSIG: ['A 13 2 3600 20270101000000 20261201000000 4711 shop.example. c2ln'], AXFR: ['shop.example. 3600 IN A 10.0.9.7'] },
          'www.shop.example': { CNAME: ['shop.example.'] },
        },
      },
    } as unknown as LabSpec)
    const run = (line: string) => stripAnsi(shell.submit(line).chunks.map((x) => x.text).join(''))
    expect(run('dig +noall +answer www.shop.example')).toMatch(/www\.shop\.example\.\s+300\tIN\tCNAME\tshop\.example\.\nshop\.example\.\s+3600\tIN\tA\t10\.0\.9\.7\n/)
    expect(run('dig @ns1.shop.example shop.example')).toContain(';; flags: qr aa rd; QUERY')
    expect(run('dig shop.example')).toContain(';; flags: qr rd ra; QUERY')
    expect(run('dig +dnssec shop.example')).toMatch(/flags: qr rd ra ad;[\s\S]*IN\tRRSIG\tA 13 2/)
    expect(run('dig shop.example ANY')).not.toMatch(/AXFR|TTL/)
    expect(run('dig +short @fake.example shop.example')).toBe('6.6.6.6\n')
    expect(run('dig +short @ns1.shop.example shop.example')).toBe('10.0.9.7\n')
    expect(run('nslookup shop.example 10.0.0.66')).toContain('Address: 6.6.6.6')
    expect(run('host shop.example fake.example')).toContain('has address 6.6.6.6')
    const trace = run('dig +trace www.shop.example')
    expect(trace).toMatch(/\.\s+\d+\tIN\tNS\ta\.root-servers\.net\.[\s\S]*example\.\s+\d+\tIN\tNS[\s\S]*shop\.example\.\s+\d+\tIN\tNS\tns1\.shop\.example\.[\s\S]*www\.shop\.example\.\s+300\tIN\tCNAME/)
    expect(trace).toContain('from 10.0.0.53#53(ns1.shop.example)')
  })

  it('shows a TTL that fits the system and the way there', () => {
    const run = admin()
    expect(run('ping -c 1 web-01')).toContain('ttl=62 ')
    expect(run('ping -c 1 desk')).toContain('ttl=128 ')
  })

  it('matches a hash in a case pattern', () => {
    const run = admin()
    expect(run(`printf '# note\\n\\nweb\\n' | while read -r n; do case "$n" in ""|"#"*) continue;; esac; echo "got $n"; done`)).toBe('got web\n')
  })

  it('sed 0,/x/ stops at the first match, even in line 1', () => {
    const shell = new Shell(lab)
    const text = (line: string) => shell.submit(line).chunks.map((c) => c.text).join('')
    expect(text("printf 'a\\nb\\nc\\nb\\n' | sed '0,/b/{/b/d}'")).toBe('a\nc\nb\n')
    expect(text("printf 'b\\nb\\n' | sed '0,/b/s/b/X/'")).toBe('X\nb\n')
    expect(text("printf 'ELF Header:\\n  Type: DYN\\n' | grep -c Type")).toBe('1\n')
  })

  it('waits for the rest of a line while a quote is open', () => {
    const shell = new Shell(lab)
    const text = (line: string) => shell.submit(line).chunks.map((c) => c.text).join('')
    expect(text('echo "one')).toContain('still open')
    expect(text('two" | wc -l')).toBe('2\n')
    expect(text("python3 -c 'def f(x):")).toContain('Ctrl+C')
    expect(text('    return x + 1')).toBe('')
    expect(text("print(f(3))'")).toBe('4\n')
    text("echo don't")
    shell.interrupt()
    expect(text("echo done # don't wait")).toBe('done\n')
  })

  it('lets one lab program answer to several names', () => {
    const shell = new Shell({ ...lab, tools: { javac: 'import sys\nprint(sys.argv)', java: '=javac' } } as LabSpec)
    expect(shell.submit('java Main x').chunks.map((c) => c.text).join('')).toBe("['java', 'Main', 'x']\n")
  })

  it('adds colours only to what goes to the screen', () => {
    const shell = new Shell(lab)
    const raw = (line: string) => shell.submit(line).chunks.map((c) => c.text).join('')
    raw("printf 'red\\nblue\\n' > /home/student/c.txt")
    expect(raw('grep red c.txt')).toContain('\x1b[')
    expect(raw('echo "$(grep red c.txt)"')).toBe('red\n')
    expect(raw('for i in 1; do grep red c.txt; done | cat')).toBe('red\n')
    expect(raw('for i in 1; do echo red; done | grep red | cat')).toBe('red\n')
    expect(raw('for i in 1; do grep red c.txt; done > out.txt; cat out.txt')).toBe('red\n')
    expect(raw('look() { grep red c.txt; }; look | cat')).toBe('red\n')
  })

  it('runs a subshell written without spaces', () => {
    const run = admin()
    expect(run('(echo b; echo a) | sort')).toBe('a\nb\n')
    expect(run("(echo 'x#1' | cut -d '#' -f 2; echo y) | tr -d '\\n'")).toBe('1y')
    expect(run('(cd /; pwd); pwd')).toBe('/\n/home/student\n')
    expect(run('echo one | (cat; echo two)')).toBe('one\ntwo\n')
    expect(run('echo "a;(b)" $(echo c)')).toBe('a;(b) c\n')
  })

  it('runs every part of a scheduled command line', () => {
    const shell = new Shell({ ...lab, cron: ['[ -f /tmp/go ] && echo one > /tmp/a; echo two > /tmp/b'] } as LabSpec)
    const run = (line: string) => stripAnsi(shell.submit(line).chunks.map((c) => c.text).join(''))
    run('touch /tmp/go')
    expect(run('cat /tmp/a /tmp/b')).toBe('one\ntwo\n')
    run('chmod o+w /tmp/go')
    expect(run('find /tmp -type f -perm -o+w')).toBe('/tmp/go\n')
    expect(run('id -un')).toBe('student\n')
  })

  it('sorts by a column, by size and by version', () => {
    const run = admin()
    expect(run('sort -t, -k2,2n a.csv')).toBe('a,9\nb,10\nc,100\n')
    expect(run('sort -t , -k 2 -nr a.csv')).toBe('c,100\nb,10\na,9\n')
    expect(run("printf '1.10\\n1.9\\n' | sort -V")).toBe('1.9\n1.10\n')
    expect(run("printf '1K\\n3M\\n200\\n' | sort -rh")).toBe('3M\n1K\n200\n')
  })

  it('shows lines around a match', () => {
    const run = admin()
    expect(run('grep -A1 -B1 ERROR app.log')).toBe('two\nERROR disk full\nthree\n')
    expect(run('grep -n -C 1 ERROR app.log')).toBe('2-two\n3:ERROR disk full\n4-three\n')
    expect(run("grep -oP 'disk \\K\\w+' app.log")).toBe('full\n')
    expect(run('grep -m1 o app.log')).toBe('one\n')
  })

  it('reads and writes dates', () => {
    const run = admin()
    expect(run("date -d '2026-12-01 +3 days' +%F")).toBe('2026-12-04\n')
    expect(run('date -d @0 +%H:%M:%S')).toBe('00:00:00\n')
    expect(run("date -d 'Dec 1 2026 14:30' '+%A %R'")).toBe('Tuesday 14:30\n')
    expect(run('date -d nonsense')).toContain('invalid date')
  })

  it('finds files by age and size', () => {
    const run = admin()
    expect(run('find . -name "*.log" -mtime +30')).toBe('./old.log\n')
    expect(run('find . -size +1M')).toBe('./big.iso\n')
    expect(run('ls -S | head -1')).toBe('big.iso\n')
    expect(run('du -h big.iso')).toBe('2.9M\tbig.iso\n')
  })

  it('packs, lists, unpacks and checks files', () => {
    const run = admin()
    run('mkdir d; cp a.csv d; tar czf d.tgz d')
    expect(run('tar tzf d.tgz')).toBe('d/\nd/a.csv\n')
    run('rm -r d; tar xzf d.tgz')
    expect(run('cat d/a.csv')).toContain('b,10')
    run('gzip app.log')
    expect(run('zgrep ERROR app.log.gz')).toBe('ERROR disk full\n')
    run('sha256sum a.csv old.log > sums; echo y >> old.log')
    expect(run('sha256sum -c sums')).toContain('a.csv: OK\nold.log: FAILED\n')
  })

  it('looks up names, mail servers and routes', () => {
    const run = admin()
    expect(run('dig +short www.shop.example')).toBe('shop.example.\n10.0.9.7\n')
    expect(run('dig +short shop.example MX')).toBe('10 mail.shop.example.\n')
    expect(run('dig nothere.example')).toContain('NXDOMAIN')
    expect(run('dig +short -x 10.0.9.7')).toBe('shop.example.\n')
    expect(run('traceroute shop.example').split('\n')).toHaveLength(5)
  })

  it('calculates and keeps lists', () => {
    const run = admin()
    expect(run("echo 'scale=2; 10/3' | bc")).toBe('3.33\n')
    expect(run('expr 3 + 4 \\* 2')).toBe('11\n')
    expect(run('mapfile -t rows < a.csv; echo "${#rows[@]} ${rows[1]}"')).toBe('3 a,9\n')
    run("echo '0 2 * * * /opt/backup.sh' | crontab -")
    expect(run('crontab -l')).toBe('0 2 * * * /opt/backup.sh\n')
  })
})

describe('basic commands', () => {
  it('knows who and where you are', () => {
    const { run } = setup()
    expect(run('whoami')).toBe('student\n')
    expect(run('pwd')).toBe('/home/student\n')
    expect(run('hostname')).toBe('cot-lab\n')
    expect(run('id')).toBe('uid=1000(student) gid=1000(student) groups=1000(student)\n')
  })

  it('lists files in columns for the terminal and one per line in pipes', () => {
    const { run } = setup()
    const ls = run('ls')
    for (const name of ['documents', 'flag1.txt', 'notes', 'scripts']) expect(ls).toContain(name)
    expect(ls.split('\n').length).toBeLessThan(4)
    expect(run('ls | cat').split('\n').filter(Boolean).length).toBeGreaterThanOrEqual(4)
    expect(run('ls -l')).toMatch(/^-rw-r--r-- 1 student student\s+\d+ \w{3} [ \d]\d (\d\d:\d\d| \d{4}) flag1\.txt$/m)
  })

  it('reads files and hides dotfiles until asked', () => {
    const { run } = setup()
    expect(run('cat flag1.txt')).toContain('COT{h3ll0_fr0m_th3_sh3ll}')
    run('cd documents')
    expect(run('pwd')).toBe('/home/student/documents\n')
    expect(run('ls')).not.toContain('.hidden_flag.txt')
    expect(run('ls -a')).toContain('.hidden_flag.txt')
    expect(run('cat .hidden_flag.txt')).toContain('COT{d0tf1l3s_ar3_n0t_1nv1s1bl3}')
    expect(run('cd -')).toBe('/home/student\n')
    expect(run('cd')).toBe('')
  })

  it('enforces permissions', () => {
    const { run } = setup()
    expect(run('cat /etc/shadow')).toBe('cat: /etc/shadow: Permission denied\n')
    expect(run('cd /root')).toBe('bash: cd: /root: Permission denied\n')
    expect(run('ls /root')).toContain("ls: cannot open directory '/root': Permission denied")
    expect(run('echo x > /etc/evil')).toBe('bash: /etc/evil: Permission denied\n')
    expect(run('cat nope.txt')).toBe('cat: nope.txt: No such file or directory\n')
  })

  it('searches with grep and find', () => {
    const { run } = setup()
    expect(run('grep COT /var/log/syslog')).toContain('COT{gr3p_f1nds_th3_n33dl3}')
    expect(run('echo $?')).toBe('0\n')
    expect(run('grep -c COT /var/log/syslog')).toBe('1\n')
    expect(run('grep nothing-like-this /var/log/syslog; echo $?')).toBe('1\n')
    expect(run('grep -o "COT{[a-z0-9_]*}" /var/log/syslog')).toBe('COT{gr3p_f1nds_th3_n33dl3}\n')
    const found = run('find / -name "*flag*" 2>/dev/null')
    expect(found).toContain('/home/student/flag1.txt')
    expect(found).not.toContain('Permission denied')
    expect(run('find / -name "*flag*"')).toContain("find: '/root': Permission denied")
  })
})

describe('pipes, redirects and sequences', () => {
  it('pipes text between commands', () => {
    const { run } = setup()
    expect(run('cat /var/log/syslog | grep -c COT')).toBe('1\n')
    expect(run("cut -d ':' -f 1 /etc/passwd | head -n 1")).toBe('root\n')
    expect(run("printf 'b\\na\\nb\\n' | sort | uniq -c")).toBe('      1 a\n      2 b\n')
    expect(run('echo -n hello | base64')).toBe('aGVsbG8=\n')
    expect(run('echo aGVsbG8= | base64 -d')).toBe('hello')
    expect(run("echo uryyb | tr 'A-Za-z' 'N-ZA-Mn-za-m'")).toBe('hello\n')
  })

  it('redirects output into files', () => {
    const { run } = setup()
    run('echo first > note.txt')
    run('echo second >> note.txt')
    expect(run('cat note.txt')).toBe('first\nsecond\n')
    expect(run('wc -l < note.txt')).toBe('2\n')
    run('cat missing.txt 2> errors.txt')
    expect(run('cat errors.txt')).toBe('cat: missing.txt: No such file or directory\n')
  })

  it('short-circuits && and ||', () => {
    const { run } = setup()
    expect(run('false && echo no || echo yes')).toBe('yes\n')
    expect(run('true && echo ran')).toBe('ran\n')
    expect(run('cd nowhere && echo moved')).toBe('bash: cd: nowhere: No such file or directory\n')
  })

  it('expands globs and variables', () => {
    const { run } = setup()
    expect(run('ls scripts/*.py | cat')).toBe('scripts/binary_to_text.py\nscripts/hello.py\n')
    expect(run('echo $HOME $USER')).toBe('/home/student student\n')
    run('NAME=Ada')
    expect(run('echo "Hi $NAME"')).toBe('Hi Ada\n')
  })
})

describe('network', () => {
  it('scans with nmap', () => {
    const { run } = setup()
    const out = run('nmap 10.10.13.37')
    expect(out).toMatch(/22\/tcp\s+open\s+ssh/)
    expect(out).toMatch(/80\/tcp\s+open\s+http/)
    expect(out).toContain('Nmap done: 1 IP address (1 host up)')
    expect(run('nmap -sV -p 22 10.10.13.37')).toContain('OpenSSH 9.6p1')
  })

  it('pings hosts', () => {
    const { run } = setup()
    expect(run('ping -c 2 nova')).toContain('2 packets transmitted, 2 received, 0% packet loss')
    expect(run('ping -c 1 10.10.13.99')).toContain('100% packet loss')
    expect(run('ping nowhere')).toBe('ping: nowhere: Name or service not known\n')
  })

  it('fetches web pages with curl', () => {
    const { run } = setup()
    expect(run('curl http://10.10.13.37/robots.txt')).toBe('User-agent: *\nDisallow: /backup/\n')
    const moved = run('curl -i http://10.10.13.37/backup')
    expect(moved).toContain('HTTP/1.1 301 Moved Permanently')
    expect(moved).toContain('Location: http://10.10.13.37/backup/')
    expect(run('curl -L http://10.10.13.37/backup')).toContain('creds.txt')
    expect(run('curl 10.10.13.37/nope')).toContain('404 Not Found')
    expect(run('curl http://10.10.13.37:22/')).toBe('curl: (1) Received HTTP/0.9 when not allowed\n')
    expect(run('curl http://nowhere/')).toBe('curl: (6) Could not resolve host: nowhere\n')
  })

  it('logs in over ssh and comes back', () => {
    const { shell, run } = setup()
    expect(run('ssh guest@10.10.13.37')).toContain("The authenticity of host '10.10.13.37 (10.10.13.37)' can't be established.")
    expect(shell.prompt).toBe('')
    expect(run('maybe')).toBe("Please type 'yes', 'no' or the fingerprint: ")
    expect(run('yes')).toContain("guest@10.10.13.37's password: ")
    expect(shell.masked).toBe(true)
    expect(run('wrong')).toBe("Permission denied, please try again.\nguest@10.10.13.37's password: ")
    const r = shell.submit('nova2026!')
    expect(r.events).toContainEqual(expect.objectContaining({ type: 'ssh-login', user: 'guest' }))
    expect(stripAnsi(shell.prompt)).toBe('guest@nova:~$ ')
    expect(run('cat flag.txt')).toContain('COT{y0u_ar3_n0w_a_n3tw0rk_trav3l3r}')
    expect(run('whoami')).toBe('guest\n')
    expect(run('cat /home/admin/notes.txt')).toContain('Permission denied')
    expect(run('exit')).toBe('logout\nConnection to 10.10.13.37 closed.\n')
    expect(stripAnsi(shell.prompt)).toBe('student@cot-lab:~$ ')
    expect(run('cat ~/.ssh/known_hosts')).toContain('10.10.13.37 ssh-ed25519')
    expect(run('ssh guest@10.10.13.37')).toBe("guest@10.10.13.37's password: ")
  })

  it('runs a single command over ssh', () => {
    const { run } = setup()
    run('ssh guest@nova cat flag.txt')
    run('yes')
    expect(run('nova2026!')).toContain('COT{y0u_ar3_n0w_a_n3tw0rk_trav3l3r}')
    expect(run('hostname')).toBe('cot-lab\n')
  })

  it('refuses ssh to machines without an SSH server', () => {
    const { run } = setup()
    expect(run('ssh 10.10.13.99')).toBe('ssh: connect to host 10.10.13.99 port 22: No route to host\n')
    expect(run('ssh localhost')).toBe('ssh: connect to host localhost port 22: Connection refused\n')
  })
})

describe('python in the terminal', () => {
  it('runs scripts, -c and piped programs', () => {
    const { run } = setup()
    expect(run('python3 scripts/binary_to_text.py')).toContain('Bits are just numbers!')
    expect(run('python3 -c "print(6 * 7)"')).toBe('42\n')
    expect(run("echo 'print(1 + 1)' | python3")).toBe('2\n')
    expect(run('python3 missing.py')).toBe("python3: can't open file '/home/student/missing.py': [Errno 2] No such file or directory\n")
    run(`python3 -c "open('out.txt', 'w').write('data')"`)
    expect(run('cat out.txt')).toBe('data')
    expect(run('python3 -c "open(\'/etc/x\', \'w\')"')).toContain("PermissionError: [Errno 13] Permission denied: '/etc/x'")
  })

  it('offers an interactive REPL', () => {
    const { shell, run } = setup()
    expect(run('python3')).toContain('Python 3.12.3')
    expect(shell.prompt).toBe('>>> ')
    expect(shell.inputKind).toBe('python')
    run('x = 5')
    expect(run('x * 2')).toBe('10\n')
    expect(run('for i in range(2):')).toBe('')
    expect(shell.prompt).toBe('... ')
    run('    print(i)')
    expect(run('')).toBe('0\n1\n')
    run('exit()')
    expect(shell.inputKind).toBe('shell')
  })

  it('answers input() interactively', () => {
    const { shell, run } = setup()
    expect(run(`python3 -c "n = input('Name? '); print('Hi', n)"`)).toBe('Name? ')
    expect(shell.prompt).toBe('')
    expect(run('Sam')).toBe('Hi Sam\n')
    expect(shell.inputKind).toBe('shell')
  })

  it('runs executable scripts by path', () => {
    const { run } = setup()
    expect(run('./scripts/binary_to_text.py')).toContain('Bits are just numbers!')
    run('echo "echo from-script" > run.sh')
    expect(run('./run.sh')).toBe('bash: ./run.sh: Permission denied\n')
    run('chmod +x run.sh')
    expect(run('./run.sh')).toBe('from-script\n')
  })
})

describe('shell conveniences', () => {
  it('completes commands and paths with Tab', () => {
    const { shell } = setup()
    expect(shell.complete('cat fla').line).toBe('cat flag1.txt ')
    expect(shell.complete('cd doc').line).toBe('cd documents/')
    expect(shell.complete('whoa').line).toBe('whoami ')
    const ambiguous = shell.complete('h')
    expect(ambiguous.candidates).toEqual(expect.arrayContaining(['head', 'help', 'history']))
  })

  it('helps with typos and pasted flags', () => {
    const { run } = setup()
    expect(run('pyhton3')).toContain('pyhton3: command not found')
    expect(run('pyhton3')).toContain('did you mean python3?')
    expect(run('COT{whatever}')).toContain('answer box')
    for (const [typo, meant] of [['sl', 'ls'], ['pdw', 'pwd'], ['gerp', 'grep'], ['cta', 'cat'], ['clera', 'clear'], ['whomai', 'whoami']]) {
      expect(run(typo)).toContain(`did you mean ${meant}?`)
    }
    expect(run('zzzzzz')).not.toContain('did you mean')
  })

  it('emits command events for lab objectives', () => {
    const { shell } = setup()
    const r = shell.submit('cat flag1.txt')
    expect(r.events).toContainEqual(expect.objectContaining({ type: 'command', name: 'cat', resolved: ['/home/student/flag1.txt'], code: 0 }))
  })

  it('clears the screen and keeps history', () => {
    const { shell, run } = setup()
    run('whoami')
    expect(shell.submit('clear').clear).toBe(true)
    expect(run('history')).toBe('    1  whoami\n    2  clear\n    3  history\n')
  })

  it('shows manual pages and help', () => {
    const { run } = setup()
    expect(run('man ls')).toContain('ls - list directory contents')
    expect(run('ls --help')).toContain('Usage: ls')
    expect(run('help')).toContain('nmap')
    expect(run('man nosuch')).toBe('No manual entry for nosuch\n')
  })
})
