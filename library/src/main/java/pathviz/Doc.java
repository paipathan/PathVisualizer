package pathviz;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;

/** Typed access to a parsed JSON object, with errors that name the file and the place in it. */
final class Doc {
    static final int VERSION = 1;

    final String where;
    private final Map<String, Object> json;

    Doc(String where, Map<String, Object> json) {
        this.where = where;
        this.json = json;
    }

    void checkVersion() {
        double version = number("version");
        if (version != VERSION) {
            throw new IllegalStateException(where + " is format version " + (int) version + ", but this pathviz library reads version "
                    + VERSION + ". Install the matching library from the Path Visualizer app.");
        }
    }

    boolean has(String key) {
        return json.get(key) != null;
    }

    String string(String key) {
        Object v = json.get(key);
        if (!(v instanceof String)) throw bad(key, "text");
        return (String) v;
    }

    double number(String key) {
        Object v = json.get(key);
        if (!(v instanceof Double)) throw bad(key, "a number");
        return (Double) v;
    }

    String oneOf(String key, String... allowed) {
        String v = string(key);
        if (!Arrays.asList(allowed).contains(v)) throw bad(key, "one of " + Arrays.toString(allowed));
        return v;
    }

    /** The objects of a list; a missing list is empty. */
    @SuppressWarnings("unchecked")
    List<Doc> list(String key) {
        Object v = json.get(key);
        if (v == null) return Collections.emptyList();
        if (!(v instanceof List)) throw bad(key, "a list");
        List<Doc> out = new ArrayList<>();
        for (Object item : (List<Object>) v) {
            if (!(item instanceof Map)) throw bad(key, "a list of objects");
            out.add(new Doc(where + " " + key + "[" + out.size() + "]", (Map<String, Object>) item));
        }
        return out;
    }

    @SuppressWarnings("unchecked")
    List<String> strings(String key) {
        Object v = json.get(key);
        if (!(v instanceof List)) throw bad(key, "a list of names");
        List<String> out = new ArrayList<>();
        for (Object item : (List<Object>) v) {
            if (!(item instanceof String)) throw bad(key, "a list of names");
            out.add((String) item);
        }
        return out;
    }

    @SuppressWarnings("unchecked")
    Doc object(String key) {
        Object v = json.get(key);
        if (!(v instanceof Map)) throw bad(key, "an object");
        return new Doc(where + " " + key, (Map<String, Object>) v);
    }

    IllegalStateException bad(String key, String expected) {
        return new IllegalStateException(where + ": \"" + key + "\" should be " + expected);
    }
}
