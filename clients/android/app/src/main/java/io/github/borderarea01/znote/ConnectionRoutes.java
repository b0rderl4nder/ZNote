package io.github.borderarea01.znote;

import java.net.URI;
import java.util.Locale;

/** Routing is selected before a new operation; submitted jobs keep their origin. */
final class ConnectionRoutes {
    interface Reachable { boolean check(String origin); }
    static boolean local(String origin){
        try{
            String host=new URI(origin).getHost();if(host==null)return false;host=host.toLowerCase(Locale.ROOT).replace("[","").replace("]","");
            if(host.equals("localhost")||host.equals("::1")||host.endsWith(".local")||host.endsWith(".lan")||host.endsWith(".home.arpa"))return true;
            if(host.contains(":"))return host.matches("f[cd][0-9a-f]{2}:.*|fe[89ab][0-9a-f]:.*");
            if(host.matches("[0-9]+(\\.[0-9]+){3}")){String[] parts=host.split("\\.");int a=Integer.parseInt(parts[0]),b=Integer.parseInt(parts[1]);for(String part:parts)if(Integer.parseInt(part)>255)return false;return a==10||a==127||a==192&&b==168||a==172&&b>=16&&b<=31;}
            return !host.contains(".");
        }catch(Exception ignored){return false;}
    }
    static String choose(String preferred,String lan,String remote,boolean localOnly,Reachable reachable){
        // A manually configured full public server keeps its existing upload
        // capability. localOnly excludes the paired link-only relay, not that
        // explicit server.
        if(!preferred.isEmpty()&&!local(preferred)&&!preferred.equals(remote))return preferred;
        if(!lan.isEmpty()&&reachable.check(lan))return lan;
        if(localOnly)return "";
        if(!remote.isEmpty())return remote;
        return preferred;
    }

    static boolean sameOrigin(String left, String right) {
        if (left == null || right == null) return false;
        try {
            URI a = new URI(left), b = new URI(right);
            return a.getHost() != null && a.getScheme() != null
                    && a.getHost().equalsIgnoreCase(b.getHost())
                    && a.getScheme().equalsIgnoreCase(b.getScheme())
                    && effectivePort(a) == effectivePort(b);
        } catch (Exception ignored) {
            return false;
        }
    }

    private static int effectivePort(URI address) {
        return address.getPort() >= 0 ? address.getPort()
                : "https".equalsIgnoreCase(address.getScheme()) ? 443 : 80;
    }

    // Private VPNs can assign RFC 6598 addresses outside the usual LAN ranges.
    static boolean privateBrowseHttp(String origin) {
        if (local(origin)) return true;
        try {
            String host = new URI(origin).getHost();
            if (host == null || !host.matches("100\\.[0-9]+\\.[0-9]+\\.[0-9]+")) return false;
            String[] parts = host.split("\\.");
            int second = Integer.parseInt(parts[1]);
            return second >= 64 && second <= 127
                    && Integer.parseInt(parts[2]) <= 255 && Integer.parseInt(parts[3]) <= 255;
        } catch (Exception ignored) {
            return false;
        }
    }

    static String browseLan(String preferred, String lan, String relay, String previous) {
        if (local(lan) && !sameOrigin(lan, relay)) return lan;
        if (local(preferred) && !sameOrigin(preferred, relay)) return preferred;
        if (local(previous) && !sameOrigin(previous, relay)) return previous;
        return "";
    }

    static String chooseBrowse(String preferred, String lan, String relay, String browse, Reachable fullServer) {
        // The link inbox cannot render a gallery. Only verified full servers may
        // satisfy a browse request, irrespective of the capture token or cookie.
        java.util.List<String> tried = new java.util.ArrayList<>();
        // A saved private browsing fallback must not take precedence over
        // the LAN remembered by older installs when a pairing was imported.
        String first = sameOrigin(preferred,browse) ? "" : preferred;
        for (String candidate : new String[]{first, lan, browse}) {
            if (candidate.isEmpty() || sameOrigin(candidate, relay)) continue;
            boolean duplicate = false;
            for (String earlier : tried) if (sameOrigin(candidate, earlier)) duplicate = true;
            if (!duplicate && fullServer.check(candidate)) return candidate;
            tried.add(candidate);
        }
        return "";
    }
}
