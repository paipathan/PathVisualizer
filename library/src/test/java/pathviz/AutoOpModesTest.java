package pathviz;

import static org.junit.Assert.*;

import com.qualcomm.robotcore.eventloop.opmode.OpModeManager;

import org.firstinspires.ftc.robotcore.internal.opmode.OpModeMeta;
import org.junit.Test;

import java.io.File;
import java.io.FileOutputStream;
import java.lang.reflect.Proxy;
import java.net.URL;
import java.util.*;
import java.util.zip.*;

public class AutoOpModesTest {
    @Test public void listsAutosInAnApk() throws Exception {
        File dir = new File(System.getProperty("java.io.tmpdir"), "~~a b+c==" + System.nanoTime());
        assertTrue(dir.mkdir());
        File apk = new File(dir, "base.apk");
        try (ZipOutputStream zip = new ZipOutputStream(new FileOutputStream(apk))) {
            for (String n : new String[] {"pathviz/settings.json", "pathviz/autos/Two Tip.json", "pathviz/autos/garden.json",
                    "pathviz/autos/old/Nested.json", "pathviz/autos/readme.txt", "assets/x.json"}) zip.putNextEntry(new ZipEntry(n));
        }
        try {
            assertEquals(Arrays.asList("garden", "Two Tip"), AutoBuilder.autosBeside(new URL("jar:" + apk.toURI() + "!/pathviz/settings.json")));
        } finally {
            assertTrue(apk.delete() && dir.delete()); // also proves the file was closed
        }
    }

    @Test public void registersEachAutoForBothAlliances() {
        List<String> made = new ArrayList<>();
        List<OpModeMeta> metas = new ArrayList<>();
        OpModeManager manager = (OpModeManager) Proxy.newProxyInstance(getClass().getClassLoader(), new Class<?>[] {OpModeManager.class},
                (proxy, method, args) -> { metas.add((OpModeMeta) args[0]); return null; });
        AutoOpModes.registerAll(manager, (auto, red) -> { made.add(auto + " " + red); return null; });
        assertEquals("[Alpha 2 true, Alpha 2 false, beta true, beta false]", made.toString());
        assertEquals("\uD83D\uDD34 Alpha 2", metas.get(0).name);
        assertEquals("R", metas.get(0).autoTransition);
        assertEquals("\uD83D\uDD35 beta", metas.get(3).name);
        assertNull(metas.get(3).autoTransition);
        assertEquals(OpModeMeta.Flavor.AUTONOMOUS, metas.get(3).flavor);
    }
}
