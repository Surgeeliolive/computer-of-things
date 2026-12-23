import { describe, expect, it } from 'vitest'
import room01 from '../../data/majors/phase0/room-01.json'
import { InteractiveScript, PythonRepl, needsMoreInput, runPythonScript, type PyHost } from './index'
import { md5, sha1, sha256, toHex } from './hash'

function run(src: string, extra: Partial<PyHost> = {}): string {
  let out = ''
  runPythonScript(src, { write: (t) => (out += t), ...extra }, { filename: 'test.py' })
  return out
}

const enc = (s: string) => new TextEncoder().encode(s)

describe('hash functions', () => {
  it('match the published test vectors', () => {
    expect(toHex(md5(enc('')))).toBe('d41d8cd98f00b204e9800998ecf8427e')
    expect(toHex(md5(enc('abc')))).toBe('900150983cd24fb0d6963f7d28e17f72')
    expect(toHex(sha1(enc('abc')))).toBe('a9993e364706816aba3e25717850c26c9cd0d89d')
    expect(toHex(sha256(enc('abc')))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    const long = enc('a'.repeat(1000))
    expect(toHex(sha256(long))).toBe('41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3')
  })
})

describe('python basics', () => {
  it('prints values like CPython', () => {
    expect(run('print("hi", 1, 2.5, True, None)')).toBe('hi 1 2.5 True None\n')
    expect(run('print(1/3, 2/2, 1e16, 1e-5, 123456789.0, 0.1 + 0.2)')).toBe('0.3333333333333333 1.0 1e+16 1e-05 123456789.0 0.30000000000000004\n')
  })

  it('does integer and float arithmetic with Python semantics', () => {
    expect(run('print(7 // 2, -7 // 2, 7 % 3, -7 % 3, 2 ** 100, 10 / 4)')).toBe('3 -4 1 2 1267650600228229401496703205376 2.5\n')
    expect(run('print(round(2.5), round(3.5), round(2.675, 2), round(1234, -2))')).toBe('2 4 2.67 1200\n')
    expect(run('print(divmod(17, 5), pow(3, 4, 5), pow(2, -1, 7), abs(-3.5))')).toBe('(3, 2) 1 4 3.5\n')
    expect(run('print(bin(10), hex(255), int("ff", 16), int("0b101", 0), int(" 42 "))')).toBe('0b1010 0xff 255 5 42\n')
  })

  it('formats strings', () => {
    expect(run('name = "Ada"\nprint(f"{name:>5}|{3.14159:.2f}|{255:08b}|{255:#x}|{1234567:,}|{0.25:.0%}")')).toBe(
      '  Ada|3.14|11111111|0xff|1,234,567|25%\n',
    )
    expect(run('print("%s is %d years, %.1f%%" % ("Ada", 36, 99.5))')).toBe('Ada is 36 years, 99.5%\n')
    expect(run('print("{} + {} = {total}".format(1, 2, total=3))')).toBe('1 + 2 = 3\n')
    expect(run('print("[{:^7}]".format("hi"), "{0:>4}|{0:<4}|".format(7))')).toBe('[  hi   ]    7|7   |\n')
    expect(run('x = 5\nprint(f"{x!r} {x * 2} {\'yes\' if x > 3 else \'no\'}")')).toBe("5 10 yes\n")
  })

  it('slices and string methods', () => {
    expect(run('s = "hello world"\nprint(s[::-1], s[0:5], s[-5:], s[::2])')).toBe('dlrow olleh hello world hlowrd\n')
    expect(run('print("a,b,,c".split(","), " x  y ".split(), "-".join(["1", "2"]), "Hello".upper().lower())')).toBe(
      "['a', 'b', '', 'c'] ['x', 'y'] 1-2 hello\n",
    )
    expect(run('print("banana".count("an"), "banana".find("nan"), "banana".replace("a", "o", 2), "  pad ".strip() + "|")')).toBe(
      '2 2 bonona pad|\n',
    )
    expect(run('print("THM{x}".startswith("THM{"), "file.txt".endswith((".py", ".txt")), "abc".zfill(5), "hi".center(6, "*"))')).toBe(
      'True True 00abc **hi**\n',
    )
  })

  it('handles collections and comprehensions', () => {
    expect(run('print([x*x for x in range(5) if x % 2 == 0], {k: len(k) for k in ["a", "bb"]}, sorted({3, 1, 2}))')).toBe(
      "[0, 4, 16] {'a': 1, 'bb': 2} [1, 2, 3]\n",
    )
    expect(run('l = [3, 1, 2]\nl.append(4)\nl.sort(reverse=True)\nprint(l, l.pop(), l.index(2), len(l))')).toBe('[4, 3, 2] 1 2 3\n')
    expect(run('d = {"b": 1, "a": 2}\nfor k, v in d.items():\n    print(k, v)\nprint(d.keys(), d.get("z", 0))')).toBe(
      "b 1\na 2\ndict_keys(['b', 'a']) 0\n",
    )
    expect(run('a = {1, 2, 3}\nb = {2, 3, 4}\nprint(a & b, a | b, a - b)')).toBe('{2, 3} {1, 2, 3, 4} {1}\n')
    expect(run('for i, (x, y) in enumerate(zip("ab", [1, 2])):\n    print(i, x, y)')).toBe('0 a 1\n1 b 2\n')
    expect(run('print(sum(x for x in range(101)), list(map(str, [1, 2])), any(c.isdigit() for c in "ab3"))')).toBe("5050 ['1', '2'] True\n")
  })

  it('supports functions, closures, globals and nonlocal', () => {
    expect(run('def fact(n):\n    return 1 if n <= 1 else n * fact(n - 1)\nprint(fact(20))')).toBe('2432902008176640000\n')
    expect(run('def f(a, b=2, *rest):\n    return a + b + sum(rest)\nprint(f(1), f(1, 3), f(1, 2, 3, 4), f(a=5))')).toBe('3 4 10 7\n')
    expect(run('count = 0\ndef inc():\n    global count\n    count += 1\ninc()\ninc()\nprint(count)')).toBe('2\n')
    expect(
      run('def counter():\n    n = 0\n    def inc():\n        nonlocal n\n        n += 1\n        return n\n    return inc\nc = counter()\nc()\nprint(c())'),
    ).toBe('2\n')
    expect(run('pairs = [("b", 2), ("a", 3), ("c", 1)]\nprint(sorted(pairs, key=lambda p: p[1]), max(pairs, key=lambda p: p[1]))')).toBe(
      "[('c', 1), ('b', 2), ('a', 3)] ('a', 3)\n",
    )
  })

  it('runs loops with break/continue/else', () => {
    expect(run('for n in range(2, 10):\n    for d in range(2, n):\n        if n % d == 0:\n            break\n    else:\n        print(n, end=" ")\nprint()')).toBe(
      '2 3 5 7 \n',
    )
    expect(run('i = 0\nwhile True:\n    i += 1\n    if i % 2:\n        continue\n    if i > 6:\n        break\n    print(i)')).toBe('2\n4\n6\n')
  })

  it('handles exceptions', () => {
    expect(run('try:\n    1/0\nexcept ZeroDivisionError as e:\n    print("caught", e)\nfinally:\n    print("done")')).toBe(
      'caught division by zero\ndone\n',
    )
    expect(run('try:\n    {}["x"]\nexcept LookupError as e:\n    print(type(e).__name__, e)')).toBe("KeyError 'x'\n")
    expect(run('try:\n    raise ValueError("bad input")\nexcept (TypeError, ValueError) as e:\n    print(repr(e))')).toBe("ValueError('bad input')\n")
    expect(run('def f():\n    try:\n        return "try"\n    finally:\n        print("cleanup")\nprint(f())')).toBe('cleanup\ntry\n')
  })

  it('prints tracebacks for uncaught errors', () => {
    const out = run('x = 1\nprint(y)')
    expect(out).toContain('Traceback (most recent call last):')
    expect(out).toContain('File "test.py", line 2, in <module>')
    expect(out).toContain("NameError: name 'y' is not defined")
    expect(run('int("abc")')).toContain("ValueError: invalid literal for int() with base 10: 'abc'")
    expect(run('"a" + 1')).toContain('TypeError: can only concatenate str (not "int") to str')
    expect(run('d = {}\nd["x"]')).toContain("KeyError: 'x'")
    expect(run('def f(a, b):\n    pass\nf(1)')).toContain("TypeError: f() missing 1 required positional argument: 'b'")
    expect(run('assert 1 == 2, "math broke"')).toContain('AssertionError: math broke')
    expect(run('def g():\n    return 1 / 0\ng()')).toContain('line 2, in g')
    expect(run('print("hi"')).toContain('SyntaxError')
    expect(run('if True:\nprint(1)')).toContain('IndentationError: expected an indented block')
  })

  it('stops runaway programs and deep recursion', () => {
    expect(run('while True:\n    pass')).toContain('TimeoutError')
    expect(run('try:\n    while True:\n        pass\nexcept Exception:\n    print("caught")')).not.toContain('caught')
    expect(run('def f():\n    return f()\nf()')).toContain('RecursionError: maximum recursion depth exceeded')
  })

  it('reads stdin with input()', () => {
    expect(run('name = input("Name? ")\nprint("Hi", name)', { stdin: ['Sam'] })).toBe('Name? Hi Sam\n')
    expect(run('input()')).toContain('EOFError: EOF when reading a line')
  })
})

describe('python modules', () => {
  it('base64, hashlib, binascii', () => {
    expect(run('import base64\nprint(base64.b64encode(b"hello").decode(), base64.b64decode("aGVsbG8="))')).toBe("aGVsbG8= b'hello'\n")
    expect(run('import hashlib\nprint(hashlib.sha256(b"abc").hexdigest())')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad\n')
    expect(run('import hashlib\nh = hashlib.md5()\nh.update("ab".encode())\nh.update(b"c")\nprint(h.hexdigest())')).toBe('900150983cd24fb0d6963f7d28e17f72\n')
    expect(run('import hashlib\nhashlib.md5("x")')).toContain('TypeError: Strings must be encoded before hashing')
    expect(run('import binascii\nprint(binascii.hexlify(b"AB"), binascii.unhexlify("4142"))')).toBe("b'4142' b'AB'\n")
    expect(run('import base64\nbase64.b64decode("abc")')).toContain('binascii.Error: Incorrect padding')
  })

  it('math, json, re, itertools', () => {
    expect(run('import math\nprint(math.sqrt(16), math.floor(2.7), math.gcd(12, 18), math.pi > 3)')).toBe('4.0 2 6 True\n')
    expect(run('import json\nprint(json.dumps({"a": [1, 2.5, None, True]}))\nprint(json.loads(\'{"x": [1, 2]}\')["x"][1])')).toBe(
      '{"a": [1, 2.5, null, true]}\n2\n',
    )
    expect(
      run('import re\nprint(re.findall(r"\\d+", "a1b22c333"))\nm = re.search(r"(?P<user>\\w+)@(\\w+)", "mail bob@example now")\nprint(m.group("user"), m.group(2), m.span())'),
    ).toBe("['1', '22', '333']\nbob example (5, 16)\n")
    expect(run('import re\nprint(re.sub(r"(\\w+)@(\\w+)", r"\\2 at \\1", "bob@nova"), re.split(r"[,;]", "a,b;c"))')).toBe("nova at bob ['a', 'b', 'c']\n")
    expect(run('from itertools import product\nprint(["".join(p) for p in product("ab", repeat=2)])')).toBe("['aa', 'ab', 'ba', 'bb']\n")
  })

  it('opens files through the host', () => {
    const files: Record<string, string> = { 'notes.txt': 'a\nb\n' }
    const host = {
      readFile: (p: string) => files[p],
      writeFile: (p: string, c: string, append: boolean) => {
        files[p] = append ? (files[p] ?? '') + c : c
      },
    }
    expect(run('with open("notes.txt") as f:\n    for line in f:\n        print(line.strip().upper())', host)).toBe('A\nB\n')
    run('with open("out.txt", "w") as f:\n    f.write("one\\n")\n    f.write("two\\n")', host)
    expect(files['out.txt']).toBe('one\ntwo\n')
  })

  it('reports unknown modules like CPython', () => {
    expect(run('import requests')).toContain("ModuleNotFoundError: No module named 'requests'")
  })
})

describe('room 01 scripts', () => {
  it('binary_to_text.py decodes its message', () => {
    const fs = room01.lab.filesystem as unknown as Record<string, Record<string, Record<string, Record<string, string>>>>
    const script = fs.home.student.scripts['binary_to_text.py']
    expect(script).toBeTruthy()
    expect(run(script)).toContain('Bits are just numbers!')
  })
})

describe('python REPL', () => {
  it('echoes expressions and handles blocks', () => {
    let out = ''
    const repl = new PythonRepl({ write: (t) => (out += t) })
    expect(repl.push('1 + 1')).toBe('done')
    expect(out).toBe('2\n')
    expect(repl.push('def sq(x):')).toBe('more')
    expect(repl.prompt).toBe('... ')
    expect(repl.push('    return x * x')).toBe('more')
    expect(repl.push('')).toBe('done')
    out = ''
    repl.push('sq(12)')
    expect(out).toBe('144\n')
    out = ''
    repl.push('undefined_name')
    expect(out).toContain('NameError')
    expect(repl.push('exit()')).toBe('exit')
  })

  it('knows when a statement is incomplete', () => {
    expect(needsMoreInput(['x = [1,'])).toBe(true)
    expect(needsMoreInput(['x = [1,', '2]'])).toBe(false)
    expect(needsMoreInput(['for i in range(3):'])).toBe(true)
    expect(needsMoreInput(['for i in range(3):', '    print(i)', ''])).toBe(false)
    expect(needsMoreInput(['print("hi")'])).toBe(false)
  })
})

describe('interactive input()', () => {
  it('replays a script as lines arrive', () => {
    let out = ''
    const s = new InteractiveScript('name = input("Name? ")\nage = int(input("Age? "))\nprint(f"{name} is {age}")', { write: (t) => (out += t) })
    expect(s.start()).toEqual({ state: 'input' })
    expect(out).toBe('Name? ')
    expect(s.provide('Sam')).toEqual({ state: 'input' })
    expect(out).toBe('Name? Age? ')
    expect(s.provide('20')).toEqual({ state: 'done', exitCode: 0 })
    expect(out).toBe('Name? Age? Sam is 20\n')
  })

  it('keeps random numbers and file writes consistent across replays', () => {
    let out = ''
    let log = ''
    const host: PyHost = {
      write: (t) => (out += t),
      readFile: () => log,
      writeFile: (_p, c, append) => {
        log = append ? log + c : c
      },
    }
    let pending = ''
    host.begin = () => (pending = log)
    host.rollback = () => (log = pending)
    const s = new InteractiveScript('import random\nn = random.randint(1, 10**9)\nprint(n)\nopen("log.txt", "a").write("x")\ninput()\nprint(n)', host)
    expect(s.start().state).toBe('input')
    expect(s.provide('').state).toBe('done')
    const [a, b] = out.trim().split('\n')
    expect(a).toBe(b)
    expect(log).toBe('x')
  })

  it('does not apply REPL side effects twice', () => {
    let out = ''
    const repl = new PythonRepl({ write: (t) => (out += t) })
    repl.push('total = []')
    expect(repl.push('for i in range(2): total.append(int(input("n? ")))')).toBe('input')
    expect(repl.waitingForInput).toBe(true)
    expect(repl.push('5')).toBe('input')
    expect(repl.push('7')).toBe('done')
    expect(out).toBe('n? n? ')
    out = ''
    repl.push('total')
    expect(out).toBe('[5, 7]\n')
  })

  it('raises EOFError on Ctrl+D and KeyboardInterrupt on Ctrl+C', () => {
    let out = ''
    const repl = new PythonRepl({ write: (t) => (out += t) })
    repl.push('x = input()')
    expect(repl.endOfInput()).toBe('done')
    expect(out).toContain('EOFError')
    out = ''
    repl.push('y = input("? ")')
    repl.cancel()
    expect(out).toContain('KeyboardInterrupt')
    expect(repl.prompt).toBe('>>> ')
  })
})
