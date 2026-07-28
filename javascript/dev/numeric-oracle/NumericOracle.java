import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;

public final class NumericOracle {

    private NumericOracle() {}

    private static final double[] INPUTS = {
        0.0, -0.0, Double.NaN, Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY,
        Double.MIN_VALUE, 2.225073858507201e-308, Double.MIN_NORMAL, Double.MAX_VALUE,
        1.0, -1.0, 0.5, -0.5, 1.5, -1.5, 2.5, -2.5, 0.1,
        0.125, 0.375,
        2.0, Math.nextDown(2.0), Math.nextUp(2.0),
        10.0, Math.nextDown(10.0), Math.nextUp(10.0),
        340.0, Math.nextDown(340.0), Math.nextUp(340.0),
        0.1, Math.nextDown(0.1), Math.nextUp(0.1),
        1.0, Math.nextDown(1.0), Math.nextUp(1.0),
        0.05, 0.15, 0.25, 0.005, 0.015, 0.0005, 0.0015,
        0.1 + 0.2, 1e-7, 1e21, 1e308, -1e308,
        2147483647.0, 2147483648.0, -2147483648.0, -2147483649.0,
        9223372036854775808.0, -9223372036854775808.0,
        9007199254740992.0,
        1.33, 0.083, 25.0, 100.0,
        341.0, 1.555, 0.0835,
    };

    public static void main(String[] args) throws Exception {
        Path sourcePath = Path.of("dev/numeric-oracle/NumericOracle.java");
        String sha256 = sha256Hex(Files.readAllBytes(sourcePath));
        String runtime = System.getProperty("java.runtime.name") + " "
            + System.getProperty("java.runtime.version");

        StringBuilder sb = new StringBuilder();
        sb.append("{\n");
        sb.append("  \"version\": 1,\n");
        sb.append("  \"helper\": {\n");
        sb.append("    \"source\": \"dev/numeric-oracle/NumericOracle.java\",\n");
        sb.append("    \"sha256\": \"").append(sha256).append("\",\n");
        sb.append("    \"runtime\": \"").append(escapeJson(runtime)).append("\"\n");
        sb.append("  },\n");
        sb.append("  \"vectors\": [\n");

        for (int i = 0; i < INPUTS.length; i++) {
            double v = INPUTS[i];
            long bits = Double.doubleToLongBits(v);
            String bitsHex = "0x" + HexFormat.of().withUpperCase().toHexDigits(bits);
            String javaString = Double.toString(v);

            sb.append("    {\n");
            sb.append("      \"id\": \"v").append(i).append("\",\n");
            sb.append("      \"category\": \"generated\",\n");
            sb.append("      \"input_bits\": \"").append(bitsHex).append("\",\n");
            sb.append("      \"input_java_string\": \"").append(escapeJson(javaString)).append("\",\n");
            sb.append("      \"operations\": {\n");
            sb.append("        \"toLong\": { \"result\": \"").append((long) v).append("\" },\n");
            sb.append("        \"toInt\": { \"result\": \"").append((int) v).append("\" },\n");
            sb.append("        \"mathRound\": { \"result\": \"").append(Math.round(v)).append("\" }\n");
            sb.append("      }\n");
            sb.append("    }");
            if (i < INPUTS.length - 1) sb.append(",");
            sb.append("\n");
        }

        sb.append("  ]\n");
        sb.append("}\n");

        Path output = Path.of("test/vectors/java-numeric-v1.json");
        Path temp = Path.of("test/vectors/java-numeric-v1.json.tmp");
        Files.writeString(temp, sb.toString(), StandardCharsets.UTF_8);
        Files.move(temp, output, java.nio.file.StandardCopyOption.ATOMIC_MOVE,
            java.nio.file.StandardCopyOption.REPLACE_EXISTING);
    }

    private static String sha256Hex(byte[] data) throws NoSuchAlgorithmException {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        return HexFormat.of().formatHex(md.digest(data));
    }

    private static String escapeJson(String s) {
        return s.replace("\\", "\\\\").replace("\"", "\\\"");
    }
}
