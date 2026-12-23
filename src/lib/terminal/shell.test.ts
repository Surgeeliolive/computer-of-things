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
    expect(run('cat flag1.txt')).toContain('THM{h3ll0_fr0m_th3_sh3ll}')
    run('cd documents')
    expect(run('pwd')).toBe('/home/student/documents\n')
    expect(run('ls')).not.toContain('.hidden_flag.txt')
    expect(run('ls -a')).toContain('.hidden_flag.txt')
    expect(run('cat .hidden_flag.txt')).toContain('THM{d0tf1l3s_ar3_n0t_1nv1s1bl3}')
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
    expect(run('grep THM /var/log/syslog')).toContain('THM{gr3p_f1nds_th3_n33dl3}')
    expect(run('echo $?')).toBe('0\n')
    expect(run('grep -c THM /var/log/syslog')).toBe('1\n')
    expect(run('grep nothing-like-this /var/log/syslog; echo $?')).toBe('1\n')
    expect(run('grep -o "THM{[a-z0-9_]*}" /var/log/syslog')).toBe('THM{gr3p_f1nds_th3_n33dl3}\n')
    const found = run('find / -name "*flag*" 2>/dev/null')
    expect(found).toContain('/home/student/flag1.txt')
    expect(found).not.toContain('Permission denied')
    expect(run('find / -name "*flag*"')).toContain("find: '/root': Permission denied")
  })
})

describe('pipes, redirects and sequences', () => {
  it('pipes text between commands', () => {
    const { run } = setup()
    expect(run('cat /var/log/syslog | grep -c THM')).toBe('1\n')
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
    expect(run('cat flag.txt')).toContain('THM{y0u_ar3_n0w_a_n3tw0rk_trav3l3r}')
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
    expect(run('nova2026!')).toContain('THM{y0u_ar3_n0w_a_n3tw0rk_trav3l3r}')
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
    expect(shell.complete('who').line).toBe('whoami ')
    const ambiguous = shell.complete('h')
    expect(ambiguous.candidates).toEqual(expect.arrayContaining(['head', 'help', 'history']))
  })

  it('helps with typos and pasted flags', () => {
    const { run } = setup()
    expect(run('pyhton3')).toContain('pyhton3: command not found')
    expect(run('pyhton3')).toContain('did you mean python3?')
    expect(run('THM{whatever}')).toContain('answer box')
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
