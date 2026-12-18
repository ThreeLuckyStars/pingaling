# A stand-in for PyYAML (1.3.23 relay-map check), for running the helper's RM_PY where PyYAML isn't installed: the
# names RM_PY uses (SafeLoader's check_node, get_node and dispose; the node classes; YAMLError and its marks), with a
# "composer" that reads JSON (which is YAML) into nodes, every key in double quotes as JSON writes them, except a key
# that starts "plain:" (its style None, the prefix dropped). A file with DUPANCHOR in it: PyYAML's error for an anchor
# named twice; one with BROKEN in it: a parse error at that line. A key's start_mark: the first line with it, as JSON
# writes it. Made-up data only.
import json


class YAMLError(Exception):
    pass


class Mark(object):
    def __init__(self, line):
        self.line = line


class MarkedYAMLError(YAMLError):
    def __init__(self, context=None, context_mark=None, problem=None, problem_mark=None):
        YAMLError.__init__(self, context or problem)
        self.context, self.context_mark = context, context_mark
        self.problem, self.problem_mark = problem, problem_mark


class ComposerError(MarkedYAMLError):
    pass


class ParserError(MarkedYAMLError):
    pass


class Node(object):
    def __init__(self, value, style=None):
        self.value, self.style = value, style


class ScalarNode(Node):
    pass


class SequenceNode(Node):
    pass


class MappingNode(Node):
    pass


def _node(x, lines):
    if isinstance(x, dict):
        pairs = []
        for k, v in x.items():
            if k.startswith("plain:"):
                kn = ScalarNode(k[6:], None)
            else:
                kn = ScalarNode(k, '"')
            for i, l in enumerate(lines):
                if json.dumps(k) in l:
                    kn.start_mark = Mark(i)
                    break
            pairs.append((kn, _node(v, lines)))
        return MappingNode(pairs)
    if isinstance(x, list):
        return SequenceNode([_node(v, lines) for v in x])
    return ScalarNode(json.dumps(x))


class SafeLoader(object):
    def __init__(self, data):
        self.text = data.decode("utf-8") if isinstance(data, bytes) else data

    def check_node(self):
        return self.text.strip() != ""

    def get_node(self):
        lines = self.text.split("\n")
        for i, l in enumerate(lines):
            if "DUPANCHOR" in l:
                raise ComposerError("found duplicate anchor 'home'; first occurrence", Mark(0),
                                    "second occurrence", Mark(i))
            if "BROKEN" in l:
                raise ParserError("while parsing a block mapping", Mark(0), "expected <block end>", Mark(i))
        return _node(json.loads(self.text), lines)

    def dispose(self):
        pass
