# PC and console on different networks

Most people run Cooked on a PC that sits on the same home network as the Xbox, and the stream just connects. If your PC and your console are on **different subnets** (a laptop on one Wi-Fi network and the Xbox on a wired VLAN, a guest network, a second router), the stream can get stuck before the first frame. This guide walks you through it.

The examples use made-up addresses. Swap in your own:

| What | Example |
| --- | --- |
| PC | `192.168.1.50` on `192.168.1.0/24` |
| Router address on the PC's side | `192.168.1.1` |
| Xbox | `10.20.0.15` on `10.20.0.0/24` |
| Router interface on the Xbox's side | `br-lan.20` |

## 1. Is this your problem?

You're likely in this case if:

- The page says **"Connecting to the console…"** and the video stays black.
- The console did start remote play (the status got past "Waiting for the console" and "Console ready").
- In the **Checks** box, **Network link** stays on `checking` or ends on `failed`, and **Encryption handshake** stays on `new`.
- Your PC's address and the console's address start differently (for example `192.168.1.x` and `10.20.0.x`).

What the Checks rows tell you:

| Row | What it means |
| --- | --- |
| **Your side offered** | The addresses your PC told the console to try. `host (hidden by browser)` means the browser hid your real local address (see step 2). |
| **Console offered** | The addresses the console told your PC to try. The console's local address and port (often `:9002`) should be in there. |
| **Paths tried** | How many address pairs were tested and how they ended. `in-progress` that never turns into `succeeded` means packets go out but answers don't come back. |
| **Network link** | `connected` means a path worked. `failed` means none did. |
| **Encryption handshake** | Only moves to `connected` after a path works. |

A working stream shows something like: Network link `connected`, Paths tried `1 succeeded`, Encryption handshake `connected`.

**Cross-check with Greenlight.** If [Greenlight](https://github.com/unknownskl/greenlight) also hangs from the same PC, the problem is the network between the PC and the console, not Cooked.

## 2. Let the page share your PC's local address

Chrome and Edge hide your PC's local address from web pages (they show a random `.local` name instead) unless the page may use the microphone or camera. The console can't reach a `.local` name on another subnet.

1. Before you press **Start stream**, open **PC on a different network from the Xbox?** under the console list.
2. Press **Share this PC's local address** and allow the microphone. The page opens the microphone and closes it straight away. Nothing is recorded.
3. The button changes to **"Local address shared. Start the stream again."**
4. Start the stream. **Your side offered** should now show plain host addresses (for example `12 host, 3 srflx`) instead of `hidden by browser`.

If **Paths tried** now shows `in-progress` but never `succeeded`, the addresses are fine and something on the network is dropping the packets. Go on to step 3.

## 3. Check there's a route

From the PC:

```
ping 10.20.0.15
tracert 10.20.0.15
```

`tracert` is the Windows name; it's `traceroute` on Mac and Linux. The trace should go through your router. If it goes out to the internet instead, the PC has no route to the console's subnet; fix the route on the router (or the PC) first. A ping that fails is not proof on its own, since many firewalls drop ping, but a route that leaves your house is.

## 4. Allow the stream through the router's firewall

The stream is UDP. The PC sends to the console's port (often `9002`), and the console answers back. Your router needs a rule that **forwards UDP from the PC to the console**. Answers ride back on the same connection, so you usually don't need a rule in the other direction.

The rule has to name the **firewall zone the console's network is actually in**. This is the easiest thing to get wrong: a rule aimed at the wrong zone matches nothing and fails silently.

### Worked example: OpenWrt (fw4)

Run these on the router over SSH.

**Find the interface the router uses to reach the console:**

```
ip route get 10.20.0.15
```

```
10.20.0.15 dev br-lan.20 src 10.20.0.1 uid 0
```

The device is `br-lan.20`.

**Find which network (logical interface) that device belongs to:**

```
for i in $(ubus list 'network.interface.*' | cut -d. -f3); do
  echo "$i $(ifstatus "$i" | jsonfilter -e '@.l3_device')"
done
```

Look for the line ending in `br-lan.20`, for example `lab br-lan.20`. The network is `lab`.

**Find which zone that network is in:**

```
uci show firewall | grep "\.network=.*'lab'"
```

```
firewall.@zone[0].network='lan' 'lab'
```

Then read that zone's name:

```
uci get firewall.@zone[0].name
```

```
lan
```

So the console is in the `lan` zone, even though you might have guessed a different one. Do the same for the PC's address to find its zone (here, say, `wan`).

**Add the rule** (source zone = the PC's zone, destination zone = the console's zone):

```
uci add firewall rule
uci set firewall.@rule[-1].name='Cooked-PC-to-console'
uci set firewall.@rule[-1].src='wan'
uci set firewall.@rule[-1].src_ip='192.168.1.50'
uci set firewall.@rule[-1].dest='lan'
uci set firewall.@rule[-1].dest_ip='10.20.0.15'
uci set firewall.@rule[-1].proto='udp'
uci set firewall.@rule[-1].target='ACCEPT'
uci commit firewall
fw4 reload
```

Or in `/etc/config/firewall`:

```
config rule
	option name 'Cooked-PC-to-console'
	option src 'wan'
	option src_ip '192.168.1.50'
	option dest 'lan'
	option dest_ip '10.20.0.15'
	option proto 'udp'
	option target 'ACCEPT'
```

**Check the rule matches.** Start a stream, then:

```
nft list ruleset | grep -i cooked
```

The rule's packet counter should go up. If it stays at 0, the zones or addresses in the rule don't match the real traffic.

On other routers (pfSense, OPNsense, UniFi, consumer routers) the idea is the same: allow UDP from the PC's address to the console's address, on the interface or VLAN the console really sits on.

## 5. See where the packets stop

With the stream trying to connect, capture on the router:

```
tcpdump -ni any udp and host 10.20.0.15
```

On Linux, `-i any` labels each packet `In` (arrived at the router) or `Out` (left the router).

| What you see | What it means |
| --- | --- |
| `In` from the PC, no matching `Out` toward the console | The router is **dropping** it. Fix the rule in step 4. |
| `In` from the PC **and** `Out` toward the console | The router is **forwarding** it. Look at the answers next. |
| Answers from the console leave toward the PC **from `10.20.0.15`** | Good. If the PC still sees nothing, check the PC's own firewall (step 7). |
| Answers leave toward the PC **from the router's address** (`192.168.1.1`) | Masquerade is rewriting them. See step 6. |
| Nothing at all | The PC isn't sending to the console. Go back to step 2. |

## 6. Masquerade (NAT) as a second cause

If the PC's zone has masquerading turned on (common when the PC sits on a router's "wan" side), the router can rewrite the console's answers so they appear to come from the router itself. The browser throws those answers away: a connectivity check only counts if the answer comes from the address it asked.

Ways out, from least to most change:

- Exclude this traffic from NAT. On OpenWrt fw4:

  ```
  config nat
  	option name 'No-NAT-console-to-PC'
  	option src 'wan'
  	option src_ip '10.20.0.15'
  	option dest_ip '192.168.1.50'
  	option proto 'udp'
  	option target 'ACCEPT'
  ```

  Then `fw4 reload`. Check that `src` is the zone the traffic **leaves** through (the PC's zone).
- Limit masquerading on that zone to traffic going to the internet, using `masq_src` or `masq_dest`.
- Move the PC (or the console) onto a network that doesn't masquerade between them.

## 7. The PC's own firewall

If the router forwards the console's answers with the right address but the stream still doesn't connect, the PC may be dropping them. On Windows, check that Windows Defender Firewall allows your browser on the network profile you're using (Private or Public). A quick test is to allow the browser on that profile, try again, and tighten it afterwards.

## Still stuck?

Open an issue with:

- Your Checks box (blank out your public IP address),
- What step 5 showed,
- Your router model and firmware,
- Whether Greenlight works from the same PC.
