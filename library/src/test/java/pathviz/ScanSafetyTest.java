package pathviz;

import static org.junit.Assert.*;

import org.junit.Test;

import java.io.File;
import java.net.*;
import java.util.*;

/** The jar has to survive the SDK's startup scan in robot apps with and without NextFTC. */
public class ScanSafetyTest {
    /** Everything the SDK and Sinister ask of a class they manage to load. */
    static Set<String> scan(ClassLoader loader) {
        Set<String> loaded = new TreeSet<>();
        File dir = new File(System.getProperty("pathviz.classes"), "pathviz");
        for (String file : dir.list()) {
            String name = "pathviz." + file.replace(".class", "");
            Class<?> c;
            try {
                c = Class.forName(name, false, loader);
            } catch (NoClassDefFoundError | ClassNotFoundException skipped) {
                continue;
            }
            c.getDeclaredMethods();
            c.getDeclaredFields();
            c.getDeclaredConstructors();
            loaded.add(name);
        }
        return loaded;
    }

    static URL[] urls(String property) throws Exception {
        List<URL> out = new ArrayList<>();
        for (String p : System.getProperty(property).split(File.pathSeparator)) out.add(new File(p).toURI().toURL());
        return out.toArray(new URL[0]);
    }

    /** Loads the library itself too, so it sees the extra jars. */
    static ClassLoader with(String... properties) throws Exception {
        List<URL> all = new ArrayList<>();
        all.add(new File(System.getProperty("pathviz.classes")).toURI().toURL());
        for (String p : properties) all.addAll(Arrays.asList(urls(p)));
        return new URLClassLoader(all.toArray(new URL[0]), ScanSafetyTest.class.getClassLoader()) {
            @Override protected Class<?> loadClass(String name, boolean resolve) throws ClassNotFoundException {
                synchronized (getClassLoadingLock(name)) {
                    if (name.startsWith("pathviz.") && findLoadedClass(name) == null) return findClass(name);
                    return super.loadClass(name, resolve);
                }
            }
        };
    }

    @Test public void withoutNextFtc() {
        Set<String> loaded = scan(getClass().getClassLoader());
        assertTrue(loaded.containsAll(Arrays.asList("pathviz.AutoRegistrar", "pathviz.NextFtcAutos", "pathviz.AutoBuilder")));
        assertFalse(loaded.contains("pathviz.NextFtcAutos$Auto"));
    }

    @Test public void withKotlinButNotNextFtc() throws Exception {
        Set<String> loaded = scan(with("kotlin"));
        assertTrue(loaded.contains("pathviz.NextFtcAutos$Maker"));
        assertFalse(loaded.contains("pathviz.NextFtcAutos$Auto"));
    }

    @Test public void knowsEveryNextFtcVersion() throws Exception {
        for (String version : new String[] {"nextftc021", "nextftc030", "nextftc040"}) {
            ClassLoader loader = with("kotlin", version);
            java.lang.reflect.Method create = loader.loadClass("pathviz.NextFtcAutos").getDeclaredMethod("create", String.class, boolean.class);
            create.setAccessible(true);
            Object opMode = create.invoke(null, "TwoTip", true);
            assertEquals("dev.nextftc.robot.opmode.BoundNextOpMode", opMode.getClass().getName());
        }
    }
}
