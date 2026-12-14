// 일꾼의 격리 브라우저가 미니서버·집 안 망·테일스케일 주소에 닿지 못하게 함 (인터넷은 그대로).
// 막힌 주소는 아무도 안 듣는 프록시(127.0.0.1:9)로 보내 연결이 실패하게 함. 페이지 안 스크립트의 요청·웹소켓에도 적용됨.
function FindProxyForURL(url, host) {
  var dead = 'PROXY 127.0.0.1:9';
  host = String(host || '').toLowerCase();
  if (host.indexOf(':') >= 0 || host.indexOf('[') >= 0) return dead; // IPv6 주소를 직접 적은 것
  if (host.indexOf('.') < 0) return dead; // 점 없는 이름(집 안 기기 이름)
  if (/(^|\.)(internal|local|lan|home|localdomain|ts\.net)$/.test(host)) return dead;
  var ip = dnsResolve(host);
  if (!ip) return dead;
  var nets = [['0.0.0.0', '255.0.0.0'], ['10.0.0.0', '255.0.0.0'], ['100.64.0.0', '255.192.0.0'], ['127.0.0.0', '255.0.0.0'], ['169.254.0.0', '255.255.0.0'],
    ['172.16.0.0', '255.240.0.0'], ['192.168.0.0', '255.255.0.0'], ['198.18.0.0', '255.254.0.0'], ['224.0.0.0', '224.0.0.0']];
  for (var i = 0; i < nets.length; i++) if (isInNet(ip, nets[i][0], nets[i][1])) return dead;
  return 'DIRECT';
}
