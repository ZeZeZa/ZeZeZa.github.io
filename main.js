  const notice = document.getElementById('notice');
  const ROSBRIDGE_ADDR = 'ws://192.168.0.216:9090';
  const SEND_HZ = 15;
  const SEND_MS = Math.round(1000 / SEND_HZ);
  const DEFAULT_TWIST = {
    linear:  { x: 0.0, y: 0.0, z: 0.0 },
    angular: { x: 0.0, y: 0.0, z: 0.0 }
  };

  let sendState = {
    action: 'idle',
    timerId: null
  };
  let speedMode = DEFAULT_TWIST.linear.x;
  let angMode = DEFAULT_TWIST.angular.x;
  let turnSpeedMode = 0;

  function twistForAction(action){
    switch(action){
      case 'forward':
        return {
          linear: { x: Number(speedMode), y: DEFAULT_TWIST.linear.y, z: DEFAULT_TWIST.linear.z },
          angular:{ x: DEFAULT_TWIST.angular.x, y: DEFAULT_TWIST.angular.y, z: DEFAULT_TWIST.angular.z }
        };
      case 'reverse':
        return {
          linear: { x: -Number(speedMode), y: 0, z: 0 },
          angular:{ x: 0, y: 0, z: 0 }
        };
      case 'left':
        return {
          linear: { x: 0, y: 0, z: 0 },
          angular:{ x: Number(turnSpeedMode), y: 0, z: 0 } 
        };
      case 'right':
        return {
          linear: { x: 0, y: 0, z: 0 },
          angular:{ x: -Number(turnSpeedMode), y: 0, z: 0 } 
        };
      case 'forward-left':
        return {
          linear: { x: Number(speedMode), y: 0, z: 0 },
          angular:{ x: Number(turnSpeedMode), y: 0, z: 0 }
        };
      case 'forward-right':
        return {
          linear: { x: Number(speedMode), y: 0, z: 0 },
          angular:{ x: -Number(turnSpeedMode), y: 0, z: 0 }
        };
      case 'stop':
      default:
        return DEFAULT_TWIST;
    }
  }

  // 开启周期发送
  function startPeriodicSend(action){
    if (sendState.action === 'idle') {
    } else {
      stopPeriodicSend();
    }
    const sendOnce = () => {
      const t = twistForAction(action);
      publishTwist('/vp/cmd_vel', t);
    };
    const sendForwardOnce = () => {
      publishTwist('/vp/cmd_vel', twistForAction('forward'));
    };
    if (action === 'forward-left' || action === 'forward-right') {
      sendState.timerId = setInterval(sendOnce, SEND_MS);
      const timeoutId = setTimeout(function(){ 
        if (sendState.action === 'idle') {
          return;
        }
        clearInterval(sendState.timerId);
      }, 15 / Number(turnSpeedMode) * 1000);
      setTimeout(function () {
        if (sendState.action === 'idle') {
          return;
        }
        sendForwardOnce();
        sendState.timerId = setInterval(sendForwardOnce, SEND_MS);
      }, 15 / Number(turnSpeedMode) * 1000 + SEND_MS);
    } else if (action === 'left' || action === 'right') {
      sendOnce();
      sendState.timerId = setInterval(sendOnce, SEND_MS);
      setTimeout(function(){
        if (sendState.timerId) {
          stopPeriodicSend();
        }
      }, angMode / Number(turnSpeedMode) * 1000);
    } else {
      sendOnce();
      sendState.timerId = setInterval(sendOnce, SEND_MS);
    }
    sendState.action = action;
    setMode(action === 'stop' ? '停止' : '运行: ' + action);
  }

  // 停止发送
  function stopPeriodicSend(){
    if(sendState.timerId){
      clearInterval(sendState.timerId);
      sendState.timerId = null;
    }
    sendState.action = 'idle';
    const intervalMs = (typeof SEND_MS !== 'undefined' && Number.isFinite(SEND_MS)) ? SEND_MS : Math.round(1000 / 15);
    const frames = 3;

    for (let i = 0; i < frames; i++) {
      const tid = setTimeout(() => {
        // publishTwist 会处理未连接时排队的逻辑
        publishTwist('/vp/cmd_vel', DEFAULT_TWIST);

        // 最后一帧发送后更新 UI 与清理
        if (i === frames - 1) {
          setMode('停止');
        }
      }, i * intervalMs);
    }
  }

  // 设置状态
  function setAction(action){
    if (action === 'stop') {
      stopPeriodicSend();
      showNotice('已停止发送');
      return;
    }

    if (action === sendState.action) {
      return;
    }

    startPeriodicSend(action);
    showNotice('已开始: ' + action + ' （' + SEND_HZ + 'Hz）', 1000);
  }

  function showNotice(txt, ms = 2000) {
    notice.innerHTML = typeof txt === 'string' ? txt :
      txt.map(line => `<div>${line}</div>`).join('');
    notice.classList.add('show');
    clearTimeout(notice._t);
    notice._t = setTimeout(() => notice.classList.remove('show'), ms);
  }

  /* WS 管理 */
  let ws = null;
  let shouldReconnect = true;
  let reconnectDelay = 1000;

  const wsDot = document.getElementById('ws-dot');
  const wsInfo = document.getElementById('ws-info');

  function setStatusConnecting(){
    if(wsDot) wsDot.style.background = '#f59e0b';
    if(wsInfo) wsInfo.textContent = '连接中...';
    setConnection(false);
  }
  function setStatusOpen(){
    if(wsDot) wsDot.style.background = '#10b981';
    if(wsInfo) wsInfo.textContent = '已连接 (ROSBridge)';
    setConnection(true);
  }
  function setStatusClosed(){
    if(wsDot) wsDot.style.background = '#ef4444';
    if(wsInfo) wsInfo.textContent = '未连接';
    setConnection(false);
  }

  const advertisedTopics = new Set();
  const pendingQueue = [];

  function connectWS(){
    if(ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
    try{
      setStatusConnecting();
      ws = new WebSocket(ROSBRIDGE_ADDR);

      ws.onopen = () => {
        reconnectDelay = 1000;
        setStatusOpen();
        console.log('Connected to ROSBridge', ROSBRIDGE_ADDR);
        showNotice('已连接到 ROSBridge', 1200);

        advertiseTopic('/vp/cmd_vel', 'geometry_msgs/Twist');

        flushPendingQueue();
      };

      ws.onmessage = (evt) => {
      };

      ws.onclose = (evt) => {
        console.warn('ROSBridge closed', evt);
        setStatusClosed();
        advertisedTopics.clear();
        if(shouldReconnect){
          setTimeout(()=> {
            reconnectDelay = Math.min(16000, reconnectDelay * 1.5);
            connectWS();
          }, reconnectDelay);
        }
      };

      ws.onerror = (err) => {
        console.error('ROSBridge error', err);
      };
    }catch(e){
      console.error('连接 ROSBridge 失败', e);
      setStatusClosed();
    }
  }

  function advertiseTopic(topic, type){
    if(!ws || ws.readyState !== WebSocket.OPEN){
      connectWS();
      pendingQueue.push({ op: 'advertise', topic, type });
      return;
    }
    if(advertisedTopics.has(topic)) return; 
    const msg = { op: 'advertise', topic: topic, type: type };
    ws.send(JSON.stringify(msg));
    advertisedTopics.add(topic);
    console.log('advertised', topic, type);
  }

  function unadvertiseTopic(topic){
    if(ws && ws.readyState === WebSocket.OPEN && advertisedTopics.has(topic)){
      const msg = { op: 'unadvertise', topic: topic };
      ws.send(JSON.stringify(msg));
      advertisedTopics.delete(topic);
      console.log('unadvertised', topic);
    } else {
      advertisedTopics.delete(topic);
    }
  }

  /* publish — 会确保先 advertise */
  function publishTwist(topic, twistObj){
    if(!ws || ws.readyState !== WebSocket.OPEN){
      connectWS();
      pendingQueue.push({ op: 'publish', topic, msg: twistObj });
      showNotice('未连接，消息已排队', 1200);
      return false;
    }

    if(!advertisedTopics.has(topic)){
      pendingQueue.push({ op: 'publish', topic, msg: twistObj });
      advertiseTopic(topic, 'geometry_msgs/Twist');
      showNotice('尚在注册 topic，已排队发送', 1200);
      return false;
    }

    const payload = { op: 'publish', topic: topic, msg: { linear: twistObj.linear, angular: twistObj.angular } };
    try{
      ws.send(JSON.stringify(payload));
      return true;
    }catch(e){
      console.error('发送失败', e);
      pendingQueue.push({ op: 'publish', topic, msg: twistObj });
      return false;
    }
  }

  function flushPendingQueue(){
    if(!ws || ws.readyState !== WebSocket.OPEN) return;
    const items = pendingQueue.splice(0, pendingQueue.length);
    items.forEach(item => {
      if(item.op === 'advertise'){
        if(!advertisedTopics.has(item.topic)){
          ws.send(JSON.stringify({ op: 'advertise', topic: item.topic, type: item.type }));
          advertisedTopics.add(item.topic);
          console.log('flushed advertise', item.topic);
        }
      } else if(item.op === 'publish'){
        if(advertisedTopics.has(item.topic)){
          ws.send(JSON.stringify({ op: 'publish', topic: item.topic, msg: item.msg }));
          console.log('flushed publish', item.topic);
        } else {
          pendingQueue.push(item);
        }
      }
    });
  }

  // 顶部连接图标（存在于页面）更新
  function setConnection(connected){
    const el = document.getElementById('connIcon');
    if(!el) return;
    el.textContent = connected ? '√' : '×';
    el.classList.toggle('ok', !!connected);
    el.classList.toggle('bad', !connected);
  }
  function setMode(t){ document.getElementById('modeText').textContent = t; }
  function setBattery(p){ document.getElementById('batteryText').textContent = p+"%"; }
  function setSpeed(v){
    speedMode = Number(v);         
    const el = document.getElementById('speedText');
    if(el) el.textContent = speedMode.toFixed(1) + " m/s";
  }
  function setAngle(a){ angMode = Number(a); document.getElementById('angleText').textContent = a+"°"; }
  function setTurnSpeed(w){ turnSpeedMode = Number(w); document.getElementById('turnSpeedText').textContent = w+"°/s"; }

  // 初始化
  document.addEventListener('DOMContentLoaded', ()=>{
    setConnection(false); setMode('停止'); setBattery(100); setSpeed(1.0); setAngle(15); setTurnSpeed(5);
    connectWS();
  });

  // 按钮绑定
  const btnTop = document.getElementById('btnTop');       // 前进
  const btnBottom = document.getElementById('btnBottom'); // 后退
  const btnLeft = document.getElementById('btnLeft');     // 左转
  const btnRight = document.getElementById('btnRight');   // 右转
  const centerBtn = document.getElementById('centerBtn'); // 停止
  const btnTopLeft = document.getElementById('btnTopLeft');
  const btnTopRight = document.getElementById('btnTopRight');

  btnTop.onclick = function (e) { showNotice('前进'); setAction('forward'); };
  btnBottom.onclick = function (e) { showNotice('后退'); setAction('reverse'); };
  btnLeft.onclick = function (e) { showNotice('左转'); setAction('left'); };
  btnRight.onclick = function (e) { showNotice('右转'); setAction('right'); };
  centerBtn.onclick = function (e) { showNotice('停止'); setAction('stop'); };
  btnTopLeft.onclick = function (e) { showNotice('左前'); setAction('forward-left'); };
  btnTopRight.onclick = function (e) { showNotice('右前'); setAction('forward-right'); };

  // 弹窗逻辑
  const modalOverlay = document.getElementById('modalOverlay');
  const popupBtn = document.getElementById('popupBtn');
  const modalClose = document.getElementById('modalClose');
  function openModal(){ modalOverlay.classList.add('show'); }
  function closeModal(){ modalOverlay.classList.remove('show'); }
  popupBtn.onclick=()=>openModal();
  modalClose.onclick=()=>closeModal();
  modalOverlay.onclick=(e)=>{ if(e.target===modalOverlay) closeModal(); };

  // 设置逻辑
  document.getElementById('applySettings').onclick = () => {
    const speedVal = document.querySelector('input[name="speed"]:checked');
    const angleVal = document.querySelector('input[name="angle"]:checked');
    const turnSpeedVal = document.querySelector('input[name="turnSpeed"]:checked');

    const messages = [];

    if (speedVal) {
      const speed = Number(speedVal.value);
      setSpeed(speed);
      messages.push(`速度设置为 ${speed} m/s`);
    }

    if (angleVal) {
      const angle = Number(angleVal.value);
      setAngle(angle);
      messages.push(`角度设置为 ${angle}°`);
    }

    if (turnSpeedVal) {
      const turnSpeed = Number(turnSpeedVal.value);
      setTurnSpeed(turnSpeed);
      messages.push(`角度设置为 ${turnSpeed}°/s`);
    }

    if (messages.length > 0) {
      showNotice(messages, 2500);
    } else {
      showNotice('请至少选择一项设置');
    }

    closeModal();
  }

  // 在页面卸载前停止重连并关闭 socket（安全清理）
  window.addEventListener('beforeunload', ()=>{
    shouldReconnect = false;
    if(ws) ws.close();
  });