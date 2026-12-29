import { describe, expect, it } from 'vitest'
import type { LabSpec } from '../../types/content'
import { Shell } from './shell'

const lab: LabSpec = {
  hostname: 'lab',
  user: 'student',
  home: '/home/student',
  network: { localIp: '10.0.0.5', gateway: '10.0.0.1', hosts: [] },
  denied: ['/root'],
  filesystem: {
    etc: { passwd: 'root:x:0:0:root:/root:/bin/bash\nstudent:x:1000:1000::/home/student:/bin/bash\nmaya:x:1002:1002::/home/maya:/bin/bash\n', group: 'root:x:0:\nstudent:x:1000:\nmaya:x:1002:\nops:x:1200:maya\n' },
    root: { 'notes.txt': 'only for root\n' },
    opt: { 'job.sh': '#!/bin/bash\necho ran >> /tmp/job.log\n' },
    tmp: {},
    home: {
      student: {
        'names.txt': 'ada\ngrace\nlinus\n',
        'sales.csv': 'fruit,qty\napple,3\npear,10\napple,4\n',
        'data.json': '[{"name":"web","port":80},{"name":"ssh","port":22}]',
        'args.sh': '#!/bin/bash\necho "$0 got $#: $1 and $2"\nfor a in "$@"; do echo "[$a]"; done\n',
      },
    },
  },
  commands: { 'systemctl status nginx': '* nginx.service - active (running)\n', 'broken --now': '[exit 3]\nit failed\n' },
  tools: { hello: 'import sys\nprint("hello", *sys.argv[1:])\n' },
  accounts: { maya: { password: 'tulips' }, student: { password: 'lab' } },
  sudo: ['(root) NOPASSWD: /usr/bin/cat /root/notes.txt', '(maya) ALL'],
  cron: ['/opt/job.sh'],
}

function run(...lines: string[]): string {
  const sh = new Shell(lab)
  let out = ''
  for (const l of lines) out = sh.submit(l).chunks.map((c) => c.text).join('')
  // eslint-disable-next-line no-control-regex
  return out.replace(/\x1b\[[0-9;]*m/g, '')
}

describe('shell scripts', () => {
  it('runs loops, tests and arithmetic', () => {
    expect(run('for i in 1 2 3; do echo $((i * i)); done')).toBe('1\n4\n9\n')
    expect(run('for ((i=0; i<3; i++)); do echo -n $i; done')).toBe('012')
    expect(run('n=3; while [ $n -gt 0 ]; do echo $n; n=$((n-1)); done')).toBe('3\n2\n1\n')
    expect(run('if [[ hello == h* && -f names.txt ]]; then echo yes; else echo no; fi')).toBe('yes\n')
    expect(run('case report.txt in *.log) echo log;; *.txt|*.md) echo text;; esac')).toBe('text\n')
    expect(run('for f in a b c d; do [ $f = b ] && continue; [ $f = d ] && break; echo $f; done')).toBe('a\nc\n')
  })

  it('expands commands, parameters, braces and arrays', () => {
    expect(run('echo "lines: $(wc -l < names.txt)"')).toBe('lines: 3\n')
    expect(run('f=/var/log/app.log; echo ${f##*/} ${f%.log} ${#f} ${x:-none} ${f/app/web}')).toBe('app.log /var/log/app 16 none /var/log/web.log\n')
    expect(run('echo {1..4} file.{txt,md}')).toBe('1 2 3 4 file.txt file.md\n')
    expect(run('a=(red green blue); a+=(pink); echo ${a[1]} ${#a[@]}; for c in "${a[@]}"; do echo -n "$c."; done')).toBe('green 4\nred.green.blue.pink.')
  })

  it('keeps words together when they are quoted', () => {
    expect(run('v="one  two"; echo $v; echo "$v"')).toBe('one two\none  two\n')
  })

  it('runs functions and script files with arguments', () => {
    expect(run('greet() { local who=$1; echo "hi $who"; return 4; }', 'greet Ada; echo $?')).toBe('hi Ada\n4\n')
    expect(run('./args.sh one "two words"')).toBe('./args.sh got 2: one and two words\n[one]\n[two words]\n')
    expect(run('bash args.sh x')).toBe('args.sh got 1: x and \n[x]\n')
  })

  it('reads files line by line and takes here-documents', () => {
    expect(run('while read -r n; do echo "- $n"; done < names.txt')).toBe('- ada\n- grace\n- linus\n')
    expect(run('while IFS=, read -r f q; do echo "$q $f"; done < sales.csv | sort -n | tail -1')).toBe('10 pear\n')
    const sh = new Shell(lab)
    sh.submit('cat > note.txt <<EOF')
    expect(sh.prompt).toBe('> ')
    sh.submit('home is $HOME')
    sh.submit('EOF')
    expect(sh.submit('cat note.txt').chunks.map((c) => c.text).join('')).toBe('home is /home/student\n')
  })

  it('passes input on to whatever reads it', () => {
    expect(run('for i in 3 1 2; do echo $i; done | sort -n | tail -1')).toBe('3\n')
    expect(run('up() { tr a-z A-Z; }; head -1 names.txt | up')).toBe('ADA\n')
    expect(run('{ read first; cat; } < names.txt')).toBe('grace\nlinus\n')
    expect(run('while read -r n; do grep -c "$n" names.txt; done < names.txt')).toBe('1\n1\n1\n')
    expect(run("printf 'x = int(input())\\nprint(x * 2)\\n' > d.py; while read -r n; do echo $n | python3 d.py; done <<< 21")).toBe('42\n')
  })

  it('compares numbers in (( ))', () => {
    expect(run('for ((i=1; i<=3; i++)); do echo -n $i; done; x=5; (( x >= 5 )) && echo big')).toBe('123big\n')
  })

  it('takes quoted text that looks like a loop as plain text', () => {
    expect(run("echo 'for (i) in { do } if (x)'")).toBe('for (i) in { do } if (x)\n')
    expect(run("cat > two.sh <<'EOF'", "echo 'one", "two'", 'EOF', 'bash two.sh')).toBe('one\ntwo\n')
  })

  it('exports variables to scripts, and runs commands with env', () => {
    expect(run('A=1; export B=2; echo \'echo "[$A][$B]"\' > s.sh; bash s.sh; env C=3 bash -c \'echo $C\'; env | grep -c "^A="')).toBe('[][2]\n3\n0\n')
  })

  it('stops an endless loop', () => {
    expect(run('while true; do :; done')).toContain('endless loop')
  })

  it('does not let a script change the shell that started it', () => {
    expect(run("echo 'cd /; x=changed' > s.sh", 'x=mine; bash s.sh; echo $x; pwd')).toBe('mine\n/home/student\n')
  })
})

describe('text tools', () => {
  it('sed', () => {
    expect(run("sed 's/a/A/g' names.txt")).toBe('AdA\ngrAce\nlinus\n')
    expect(run("sed -n '2p' names.txt")).toBe('grace\n')
    expect(run("sed -E 's/^(.)(.*)$/\\2\\1/; 3d' names.txt")).toBe('daa\nraceg\n')
    expect(run("sed -i 's/ada/eve/' names.txt; head -1 names.txt")).toBe('eve\n')
  })

  it('awk', () => {
    expect(run("awk -F, 'NR > 1 { t[$1] += $2 } END { for (f in t) print f, t[f] }' sales.csv")).toBe('apple 7\npear 10\n')
    expect(run(`awk '{ printf "%-6s|%3d\\n", $1, length($1) }' names.txt`)).toBe('ada   |  3\ngrace |  5\nlinus |  5\n')
    expect(run(`echo "a b c" | awk '{ print $NF, $1 }'`)).toBe('c a\n')
    expect(run("awk '/grace/,/linus/' names.txt")).toBe('grace\nlinus\n')
  })

  it('jq', () => {
    expect(run("jq -r '.[] | select(.port < 50) | .name' data.json")).toBe('ssh\n')
    expect(run("jq -c 'map({(.name): .port}) | add' data.json")).toBe('{"web":80,"ssh":22}\n')
  })

  it('column reads a file named after -t, as well as a pipe', () => {
    const table = 'fruit  qty\napple  3\npear   10\napple  4\n'
    expect(run('column -s , -t sales.csv')).toBe(table)
    expect(run('column -t -s , sales.csv')).toBe(table)
    expect(run('cat sales.csv | column -s , -t')).toBe(table)
  })

  it('jq reads several values after each other, over many lines or on one', () => {
    expect(run("jq . data.json > a.json; cat a.json a.json | jq -s -c 'map(length)'")).toBe('[2,2]\n')
    expect(run(`printf '{"a":"} ["}{"a":2} 3 "x y"\\n[]' | jq -c .`)).toBe('{"a":"} ["}\n{"a":2}\n3\n"x y"\n[]\n')
    expect(run(`printf '{"a":1}\\n{"a":\\n' | jq -c .`)).toContain('parse error: Invalid literal at line 2')
  })

  it('find -exec, -perm and -size', () => {
    expect(run("find . -name '*.txt' -exec wc -l {} \\;")).toBe('3 ./names.txt\n')
    expect(run('chmod 600 names.txt; find . -perm 600; chmod 4755 args.sh; find . -perm -4000 -type f; ls -l args.sh | cut -c1-10')).toBe('./names.txt\n./args.sh\n-rwsr-xr-x\n')
  })

  it('xargs, seq, diff and tee', () => {
    expect(run('seq 3 | xargs -n1 echo n')).toBe('n 1\nn 2\nn 3\n')
    expect(run('printf "a\\nb\\n" > x; printf "a\\nc\\n" > y; diff x y')).toBe('2c2\n< b\n---\n> c\n')
    expect(run('echo hi | tee copy.txt | cat; cat copy.txt')).toBe('hi\nhi\n')
  })
})

describe('lab machines', () => {
  it('prints recorded output, runs lab tools and explains what works', () => {
    expect(run('systemctl status nginx')).toBe('* nginx.service - active (running)\n')
    expect(run('systemctl status nginx | grep -c active')).toBe('1\n')
    expect(run('broken --now; echo $?')).toBe('it failed\n3\n')
    expect(run('hello big world')).toBe('hello big world\n')
    expect(run('systemctl restart nginx')).toContain('systemctl status nginx')
  })

  it('follows the sudo rules', () => {
    expect(run('cat /root/notes.txt')).toContain('Permission denied')
    expect(run('sudo cat /root/notes.txt')).toBe('only for root\n')
    expect(run('sudo cat /etc/passwd')).toContain('is not allowed to execute')
    expect(run('sudo -l')).toContain('(root) NOPASSWD: /usr/bin/cat /root/notes.txt')
  })

  it('switches accounts with a password', () => {
    expect(run('su maya', 'wrong')).toContain('Authentication failure')
    expect(run('su maya', 'tulips', 'id')).toBe('uid=1002(maya) gid=1002(maya) groups=1002(maya),1200(ops)\n')
    expect(run('su maya', 'tulips', 'exit', 'whoami')).toBe('student\n')
  })

  it('runs scheduled jobs after each command', () => {
    expect(run('pwd', 'pwd', 'cat /tmp/job.log')).toBe('ran\nran\n')
  })
})
