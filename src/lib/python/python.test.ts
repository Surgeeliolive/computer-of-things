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

  it('unpacks with * and ** in lists, tuples, sets, dicts, calls and targets', () => {
    expect(run('a = [1, 2]\nprint([*a, 3], (0, *a), {*a, 2}, [*a, *"xy"])')).toBe("[1, 2, 3] (0, 1, 2) {1, 2} [1, 2, 'x', 'y']\n")
    expect(run('t = *[1, 2], 3\nprint(t, (*t,))')).toBe('(1, 2, 3) (1, 2, 3)\n')
    expect(run('print(*[1, 2], *[3], 4, sep="-")')).toBe('1-2-3-4\n')
    expect(run('d = {"a": 1}\nprint({**d, "b": 2}, {"a": 0, **d})')).toBe("{'a': 1, 'b': 2} {'a': 1}\n")
    expect(run('def f(**k):\n    return k\nprint(f(**{"a": 1}, b=2, **{"c": 3}))')).toBe("{'a': 1, 'b': 2, 'c': 3}\n")
    expect(run('a, *b = [1, 2, 3]\n*c, d = "xyz"\ne, *f, g = 1, 2\nprint(a, b, c, d, f)')).toBe("1 [2, 3] ['x', 'y'] z []\n")
    expect(run('for x, *y in [(1, 2, 3), (4,)]:\n    print(x, y)')).toBe('1 [2, 3]\n4 []\n')
    expect(run('[a, b] = [1, 2]\nprint(a + b)')).toBe('3\n')
    expect(run('a, *b, c = [1]')).toContain('ValueError: not enough values to unpack (expected at least 2, got 1)')
    expect(run('x = *[1]')).toContain("SyntaxError: can't use starred expression here")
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

  it('reads octal and long unicode escapes', () => {
    expect(run(String.raw`print(list(b'\0\1\177\0002'), len('\033[1m'), '\101\x42', '\U0001F600' == chr(128512), '\d')`)).toBe('[0, 1, 127, 0, 50] 4 AB True \\d\n')
  })

  it('keeps a returned value while finally and __exit__ run', () => {
    const code = `
def note(x): return 'other'
def f():
    try: return 'mine'
    finally: note(1)
class Door:
    def __enter__(self): return self
    def __exit__(self, *a): note(2)
def g():
    with Door(): return 'inside'
def h():
    try: raise ValueError('x')
    except ValueError as e: return f'caught {e}'
    finally: note(3)
def k():
    for i in range(3):
        try: return i
        finally: note(4)
print(f(), g(), h(), k())
`
    expect(run(code)).toBe('mine inside caught x 0\n')
  })

  it('gives exception classes their own values and methods', () => {
    const code = `
class Low(Exception):
    limit = 10
    def __init__(self, amount, who='me'):
        super().__init__(f'{who} asked for {amount}')
        self.amount = amount
    def missing(self): return self.amount - self.limit
class Lower(Low):
    def __str__(self): return 'even lower'
class Plain(ValueError): pass
class Quiet(Exception):
    def __init__(self, v): self.v = v
try: raise Low(12, who='Ada')
except Low as e: print(e.amount, e.missing(), e, e.args)
try: raise Lower(11)
except Low as e: print(type(e).__name__, e, e.missing(), isinstance(e, Exception))
try: raise Plain('p')
except ValueError as e: print(e, e.args)
try: raise Quiet(5)
except Exception as e: print(e.v, e.args, hasattr(e, 'x'))
x = Plain('q'); x.code = 3; print(x.code)
`
    expect(run(code)).toBe("12 2 Ada asked for 12 ('Ada asked for 12',)\nLower even lower 1 True\np ('p',)\n5 (5,) False\n3\n")
  })

  it('json reads and writes open files', () => {
    const files: Record<string, string> = { 'a.json': '{"n": [1, 2]}' }
    const host = { readFile: (p: string) => files[p], writeFile: (p: string, t: string) => void (files[p] = t) }
    expect(run('import json\nd = json.load(open("a.json"))\nd["n"].append(3)\nwith open("b.json", "w") as f:\n    json.dump(d, f)\nprint(open("b.json").read())', host)).toBe('{"n": [1, 2, 3]}\n')
    expect(run('import json\njson.load("a.json")', host)).toContain("'str' object has no attribute 'read'")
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

describe('classes, generators and decorators', () => {
  const out = (source: string) => {
    let text = ''
    runPythonScript(source, { write: (t) => (text += t) })
    return text
  }

  it('runs classes with inheritance, super() and special methods', () => {
    expect(
      out(`
class Animal:
    count = 0
    def __init__(self, name):
        self.name = name
        Animal.count += 1
    def speak(self):
        return "..."
    def __str__(self):
        return f"{self.name} says {self.speak()}"

class Dog(Animal):
    def __init__(self, name, age=1):
        super().__init__(name)
        self.age = age
    def speak(self):
        return "woof"
    def __eq__(self, other):
        return self.name == other.name
    def __lt__(self, other):
        return self.age < other.age

a, b = Dog("Rex", 5), Dog("Ada")
print(a, Animal.count, isinstance(a, Animal), a == Dog("Rex"))
print([d.name for d in sorted([a, b])], type(a).__name__)
`),
    ).toBe("Rex says woof 2 True True\n['Ada', 'Rex'] Dog\n")
  })

  it('supports properties, static methods and the container methods', () => {
    expect(
      out(`
class Box:
    def __init__(self):
        self._items = {}
    @property
    def size(self):
        return len(self._items)
    @staticmethod
    def key(k):
        return k.lower()
    def __setitem__(self, k, v):
        self._items[Box.key(k)] = v
    def __getitem__(self, k):
        return self._items[self.key(k)]
    def __contains__(self, k):
        return self.key(k) in self._items
    def __iter__(self):
        return iter(self._items)
    def __len__(self):
        return self.size

b = Box()
b["A"] = 1
b["b"] = 2
print(b["a"], "B" in b, "z" in b, list(b), len(b), b.size)
`),
    ).toBe("1 True False ['a', 'b'] 2 2\n")
  })

  it('runs generators lazily and passes keyword arguments on', () => {
    expect(
      out(`
def evens():
    n = 0
    while True:
        yield n
        n += 2

def shout(f):
    def wrapper(*args, **kwargs):
        return f(*args, **kwargs).upper()
    return wrapper

@shout
def greet(name, greeting="hi"):
    return f"{greeting} {name}"

for v in evens():
    if v > 6:
        break
    print(v, end=" ")
print(greet("ada", greeting="hello"))
`),
    ).toBe('0 2 4 6 HELLO ADA\n')
  })

  it('catches the learner\'s own exceptions by their parents', () => {
    expect(
      out(`
class ShopError(Exception):
    pass
class NoStock(ShopError):
    pass
try:
    raise NoStock("pears")
except ShopError as e:
    print(type(e).__name__, e)
`),
    ).toBe('NoStock pears\n')
  })
})
