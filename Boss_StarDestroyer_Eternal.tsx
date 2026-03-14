import { useRef, useMemo, useState, useEffect, useCallback } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { Group, Vector3 } from 'three';
import { Enemy, useGameStore } from '../../../store/gameStore';
import { playSound } from '../../../utils/audio';
import { Billboard } from '@react-three/drei';

// 帝王级歼星舰"永恒号" - 最终修正版
const CONFIG = {
  SIZE: { 
    length: 150,     // Z: -75(舰首) 到 +75(舰尾) 
    width: 50,       // 后缘宽度 X:±25
    frontWidth: 16,  // 前缘宽度 X:±8
    height: 28,      
    frontHeight: 2   
  },
  POSITION: { 
    y: 25,           
    z: -80,          
    combatZ: -60     
  },
  PHASE: { P2: 0.7, P3: 0.3 },
  ATTACK: {
    mainCannonCD: 2.5,
    broadsideCD: 1.8,
    hangarCD: 4.0,
    missileCD: 3.0,
    laserCharge: 6.0,
    duration: {
      main_cannon: 1.5,
      broadside: 1.0,
      hangar_spawn: 2.0,
      missile_barrage: 1.8,
      tracking_shot: 1.2,
      doomsday: 8.0
    }
  }
};

const COLORS = {
  hull: 0xC8D0D8,
  hullDark: 0x3A4048,
  engineRed: 0xFF1A1A,
  mainWeapon: 0xFF0000,
  hangarOrange: 0xFF4400,
  bridgeCyan: 0x00FFFF,
  panel: 0x2A3038,
  stripeRed: 0xCC0000
};

export function Boss_StarDestroyer_Eternal({ enemy }: { enemy: Enemy }) {
  if (!enemy) return null;
  
  const { camera } = useThree();
  const groupRef = useRef<Group>(null);
  const mainCannonRef = useRef<Group>(null);
  
  const { gameState, isPaused, spawnEnemy, enemyKilled } = useGameStore();
  
  const [phase, setPhase] = useState(1);
  const [isCharging, setIsCharging] = useState(false);
  const [chargeProgress, setChargeProgress] = useState(0);
  const [isInvulnerable, setIsInvulnerable] = useState(false);
  const [currentAttack, setCurrentAttack] = useState('idle');
  const [isDead, setIsDead] = useState(false);
  
  const phaseLock = useRef(false);
  const chargeStartTime = useRef(0);
  const lastAttackTime = useRef<Record<string, number>>({});
  const timersRef = useRef<number[]>([]);
  const attackStartTime = useRef<number>(0);
  const deathAnimRef = useRef({ startTime: 0, particles: [] as any[] });

  const materials = useMemo(() => ({
    hull: new THREE.MeshStandardMaterial({ 
      color: COLORS.hull, roughness: 0.4, metalness: 0.7, flatShading: true 
    }),
    dark: new THREE.MeshStandardMaterial({ 
      color: COLORS.hullDark, roughness: 0.8, flatShading: true 
    }),
    engine: new THREE.MeshStandardMaterial({ 
      color: COLORS.engineRed, emissive: COLORS.engineRed, emissiveIntensity: 4 
    }),
    mainWeapon: new THREE.MeshStandardMaterial({ 
      color: COLORS.mainWeapon, emissive: COLORS.mainWeapon, emissiveIntensity: 0 
    }),
    weaponHot: new THREE.MeshStandardMaterial({ 
      color: 0xFFAA00, emissive: 0xFFAA00, emissiveIntensity: 5 
    }),
    hangar: new THREE.MeshBasicMaterial({ 
      color: COLORS.hangarOrange, transparent: true, opacity: 0.9 
    }),
    bridge: new THREE.MeshStandardMaterial({ 
      color: COLORS.bridgeCyan, emissive: COLORS.bridgeCyan, emissiveIntensity: 2, flatShading: true
    }),
    armorGrid: new THREE.MeshBasicMaterial({ color: 0x1A1F24, transparent: true, opacity: 0.6 })
  }), []);

  const { length, width, frontWidth, height, frontHeight } = CONFIG.SIZE;
  const halfL = length / 2;       // 75
  const halfW = width / 2;        // 25
  const frontHalfW = frontWidth / 2; // 8

  const getSurfaceY = (z: number) => {
    const t = (z - (-halfL)) / length;
    return frontHeight + (height - frontHeight) * t;
  };

  const getSideX = (z: number) => {
    const t = (z - (-halfL)) / length;
    return frontHalfW + (halfW - frontHalfW) * t;
  };

  const hullGeometry = useMemo(() => {
    const vertices = new Float32Array([
      -frontHalfW, frontHeight, -halfL,
      frontHalfW, frontHeight, -halfL,
      halfW, height, halfL,
      -halfW, height, halfL,
      -frontHalfW * 0.25, 0, -halfL,
      frontHalfW * 0.25, 0, -halfL,
      halfW, 0, halfL,
      -halfW, 0, halfL
    ]);
    
    const indices = [
      0, 2, 1, 0, 3, 2,
      4, 5, 6, 4, 6, 7,
      0, 3, 4, 3, 7, 4,
      1, 5, 2, 5, 6, 2,
      0, 4, 5, 0, 5, 1,
      3, 2, 6, 3, 6, 7
    ];
    
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return { mesh: geo };
  }, []);

  const clearAllTimers = useCallback(() => {
    timersRef.current.forEach(id => clearTimeout(id));
    timersRef.current = [];
  }, []);

  useEffect(() => {
    if (groupRef.current && enemy.position) {
      groupRef.current.position.set(enemy.position[0], CONFIG.POSITION.y, CONFIG.POSITION.z);
    }
    return () => {
      clearAllTimers();
      Object.values(materials).forEach(m => m.dispose());
    };
  }, [enemy.id]);

  useEffect(() => {
    if (enemy.isDying && !isDead) {
      setIsDead(true);
      deathAnimRef.current.startTime = performance.now();
      playSound('critical_explosion');
      clearAllTimers();
      deathAnimRef.current.particles = Array.from({ length: 80 }, () => ({
        pos: new Vector3((Math.random() - 0.5) * 60, (Math.random() - 0.5) * 30, (Math.random() - 0.5) * 100),
        vel: new Vector3((Math.random() - 0.5) * 25, Math.random() * 20, (Math.random() - 0.5) * 25),
        life: 1.0
      }));
    }
  }, [enemy.isDying, isDead]);

  useFrame((state, delta) => {
    if (!groupRef.current || gameState !== 'playing' || isPaused) return;
    const time = state.clock.elapsedTime;
    const group = groupRef.current;

    if (isDead) {
      const elapsed = (performance.now() - deathAnimRef.current.startTime) / 1000;
      if (elapsed > 3) { enemyKilled(enemy.id, enemy.type); return; }
      group.rotation.z += delta * 0.3;
      group.rotation.x += delta * 0.2;
      group.scale.setScalar(Math.max(0.1, 1 - elapsed * 0.3));
      materials.engine.emissiveIntensity = 5 + Math.sin(elapsed * 20) * 5;
      return;
    }

    if ((window as any).devModeEnabled && (window as any).enemiesFrozen) return;

    const hpRatio = enemy.health / enemy.maxHealth;
    if (!phaseLock.current) {
      if (hpRatio <= CONFIG.PHASE.P3 && phase === 2) {
        phaseLock.current = true;
        setPhase(3);
        setIsCharging(true);
        chargeStartTime.current = performance.now();
        playSound('doomsday_warning');
        timersRef.current.push(window.setTimeout(() => setIsInvulnerable(false), 3000));
      } else if (hpRatio <= CONFIG.PHASE.P2 && phase === 1) {
        phaseLock.current = true;
        setPhase(2);
        setIsInvulnerable(true);
        playSound('shield_up');
        spawnShieldOrbs();
        timersRef.current.push(window.setTimeout(() => {
          setIsInvulnerable(false);
          phaseLock.current = false;
        }, 4000));
      }
    }

    if (group.position.z < CONFIG.POSITION.combatZ) {
      group.position.z += delta * 10;
      group.position.y = CONFIG.POSITION.y + Math.sin(time * 1.5) * 1.5;
    } else {
      group.position.y = CONFIG.POSITION.y + Math.sin(time * 0.3) * 0.8;
    }
    group.rotation.z = Math.sin(time * 0.12) * 0.02;

    if (mainCannonRef.current && camera) {
      const target = Math.atan2(camera.position.x - group.position.x, camera.position.z - group.position.z);
      mainCannonRef.current.rotation.y = THREE.MathUtils.lerp(mainCannonRef.current.rotation.y, target, delta * 1.2);
    }

    if (!isCharging) executeAttacks(time);
    else updateDoomsdayCharge();

    if (currentAttack !== 'idle' && attackStartTime.current > 0) {
      const attackTime = (performance.now() - attackStartTime.current) / 1000;
      const duration = CONFIG.ATTACK.duration[currentAttack as keyof typeof CONFIG.ATTACK.duration];
      if (attackTime > duration) { setCurrentAttack('idle'); attackStartTime.current = 0; }
      else {
        const p = attackTime / duration;
        if (currentAttack === 'main_cannon') materials.mainWeapon.emissiveIntensity = 3 + Math.sin(p * Math.PI * 4) * 2;
        else if (currentAttack === 'broadside') materials.weaponHot.emissiveIntensity = p < 0.3 ? 5 : 0;
        else if (currentAttack === 'hangar_spawn') materials.hangar.opacity = 0.9 + Math.sin(p * Math.PI * 3) * 0.1;
      }
    }

    if (enemy.position) {
      enemy.position[0] = group.position.x;
      enemy.position[1] = group.position.y;
      enemy.position[2] = group.position.z;
    }
  });

  const executeAttacks = (time: number) => {
    const last = lastAttackTime.current;
    if (phase === 1) {
      if (time - (last.main || 0) > CONFIG.ATTACK.mainCannonCD) { fireMainCannon(); last.main = time; }
      if (time - (last.side || 0) > CONFIG.ATTACK.broadsideCD) { fireBroadside(); last.side = time; }
    } else if (phase === 2) {
      if (time - (last.main || 0) > CONFIG.ATTACK.mainCannonCD * 0.8) { fireMainCannon(); last.main = time; }
      if (time - (last.hangar || 0) > CONFIG.ATTACK.hangarCD) { fireHangarSpawn(); last.hangar = time; }
      if (time - (last.track || 0) > 2.5) { fireTrackingShot(); last.track = time; }
    } else if (phase === 3) {
      if (time - (last.main || 0) > 1.5) { fireMainCannon(); last.main = time; }
      if (time - (last.missile || 0) > CONFIG.ATTACK.missileCD) { fireMissileBarrage(); last.missile = time; }
      if (time - (last.side || 0) > 1.0) { fireBroadside(); last.side = time; }
    }
  };

  const fireMainCannon = () => {
    setCurrentAttack('main_cannon');
    attackStartTime.current = performance.now();
    playSound('heavy_laser');
    materials.mainWeapon.emissiveIntensity = 5;
    timersRef.current.push(window.setTimeout(() => materials.mainWeapon.emissiveIntensity = 0, 200));
    
    for (let i = 0; i < 3; i++) {
      timersRef.current.push(window.setTimeout(() => {
        if (!groupRef.current) return;
        // 炮弹从底部向下发射
        const spawnPos = new Vector3(
          groupRef.current.position.x,
          groupRef.current.position.y - 8, // 炮口下方
          groupRef.current.position.z - 75  // 舰首
        );
        spawnEnemy({
          id: `laser_${Date.now()}_${i}`,
          type: 'heavy_laser',
          position: [spawnPos.x, spawnPos.y, spawnPos.z],
          health: 999, maxHealth: 999, speed: 40,
          rotation: [0, mainCannonRef.current?.rotation.y || 0, 0],
          isDying: false
        });
      }, i * 150));
    }
  };

  const fireBroadside = () => {
    setCurrentAttack('broadside');
    attackStartTime.current = performance.now();
    const side = Math.random() > 0.5 ? 1 : -1;
    if (!groupRef.current) return;
    
    const zPos = 0;
    const sideX = getSideX(zPos) + 2;
    
    spawnEnemy({
      id: `bolt_${Date.now()}`,
      type: 'plasma_bolt',
      position: [
        groupRef.current.position.x + sideX * side,
        groupRef.current.position.y + getSurfaceY(zPos) * 0.5,
        groupRef.current.position.z + zPos
      ],
      health: 1, maxHealth: 1, speed: 22,
      rotation: [0, side * 0.5, 0],
      isDying: false
    });
  };

  const fireHangarSpawn = () => {
    setCurrentAttack('hangar_spawn');
    attackStartTime.current = performance.now();
    playSound('hangar_open');
    materials.hangar.opacity = 1;
    timersRef.current.push(window.setTimeout(() => materials.hangar.opacity = 0.9, 500));
    
    for (let i = 0; i < 4; i++) {
      timersRef.current.push(window.setTimeout(() => {
        spawnEnemy({
          id: `fighter_${Date.now()}_${i}`,
          type: 'tie_fighter',
          position: [enemy.position[0] + (i - 1.5) * 6, enemy.position[1] - 6, enemy.position[2] - 20],
          health: 50000, maxHealth: 50000, speed: 12, isDying: false
        });
      }, i * 250));
    }
  };

  const fireTrackingShot = () => {
    setCurrentAttack('tracking_shot');
    attackStartTime.current = performance.now();
    spawnEnemy({
      id: `homing_${Date.now()}`,
      type: 'homing_missile',
      position: [enemy.position[0], enemy.position[1] + 8, enemy.position[2] - 30],
      health: 2, maxHealth: 2, speed: 10, isDying: false
    });
  };

  const fireMissileBarrage = () => {
    setCurrentAttack('missile_barrage');
    attackStartTime.current = performance.now();
    playSound('missile_volley');
    
    for (let i = 0; i < 16; i++) {
      const angle = (i / 16) * Math.PI * 2;
      spawnEnemy({
        id: `missile_${Date.now()}_${i}`,
        type: 'missile',
        position: [
          enemy.position[0] + Math.cos(angle) * 25,
          enemy.position[1] + Math.sin(angle) * 8,
          enemy.position[2] + Math.sin(angle) * 10
        ],
        health: 1, maxHealth: 1, speed: 15 + Math.random() * 5,
        rotation: [0, angle, 0], isDying: false
      });
    }
  };

  const updateDoomsdayCharge = () => {
    const elapsed = (performance.now() - chargeStartTime.current) / 1000;
    const progress = Math.min(elapsed / CONFIG.ATTACK.laserCharge, 1);
    setChargeProgress(progress);
    materials.mainWeapon.emissiveIntensity = progress * 10;
    materials.engine.emissiveIntensity = 4 + progress * 6;
    
    if (progress >= 1) {
      playSound('super_laser');
      spawnEnemy({
        id: `doomsday_${Date.now()}`,
        type: 'doomsday_laser',
        position: [enemy.position[0], enemy.position[1] - 8, enemy.position[2] - 75],
        health: 9999, maxHealth: 9999, speed: 0, isDying: false
      });
      setIsCharging(false);
      materials.mainWeapon.emissiveIntensity = 0;
    }
  };

  const spawnShieldOrbs = () => {
    for (let i = 0; i < 6; i++) {
      const angle = (i / 6) * Math.PI * 2;
      spawnEnemy({
        id: `shield_${enemy.id}_${i}_${Date.now()}`,
        type: 'shield_orb',
        position: [
          enemy.position[0] + Math.cos(angle) * 45,
          enemy.position[1] + Math.sin(angle) * 15,
          enemy.position[2] + Math.sin(angle) * 20
        ],
        health: 200000, maxHealth: 200000, speed: 0, isDying: false
      });
    }
  };

  // 坐标定义
  const cannonZ = -halfL;
  const cannonY = 0;
  
  const bridgeZ = 65;
  const bridgeBaseY = getSurfaceY(bridgeZ);
  const bridgeCenterY = bridgeBaseY + 2.5;
  
  const engineZ = halfL;
  const engineOutward = 28;
  const engineY = 14;

  return (
    <group ref={groupRef} rotation={[0, Math.PI, 0]}>
      <mesh geometry={hullGeometry.mesh} castShadow receiveShadow>
        <primitive object={materials.hull} attach="material" />
      </mesh>

      {/* 纵向甲板线（仅前段，避免后缘悬空） */}
      {[0, -6, 6].map((xOffset, i) => (
        <mesh key={`deck-${i}`} position={[xOffset, getSurfaceY(-30) + 0.15, -30]}>
          <boxGeometry args={[0.15, 0.1, 80]} />
          <primitive object={materials.armorGrid} attach="material" />
        </mesh>
      ))}

      {/* 横向分段线 */}
      {[-60, -30, 0, 30, 60].map((zPos, i) => {
        const widthAtZ = getSideX(zPos) * 1.6;
        return (
          <mesh key={`seg-${i}`} position={[0, getSurfaceY(zPos) + 0.15, zPos]}>
            <boxGeometry args={[widthAtZ, 0.1, 0.3]} />
            <primitive object={materials.armorGrid} attach="material" />
          </mesh>
        );
      })}

      {/* 侧面格栅 */}
      {[-1, 1].map(side => 
        [45, 50, 55, 60].map((zPos, i) => {
          const sideX = getSideX(zPos);
          return (
            <mesh key={`g-${side}-${i}`} position={[sideX * side + 0.2 * side, getSurfaceY(zPos) * 0.6, zPos]}>
              <boxGeometry args={[0.2, 6, 0.4]} />
              <primitive object={materials.armorGrid} attach="material" />
            </mesh>
          );
        })
      )}

      {/* 侧面阴影线 */}
      {[-1, 1].map(side => (
        <mesh key={`shadow-${side}`} position={[getSideX(0) * side, 0.1, 0]}>
          <boxGeometry args={[0.2, 0.2, 140]} />
          <primitive object={materials.dark} attach="material" />
        </mesh>
      ))}

      {/* 主炮组 - 修正：垂直向下，贴合底部 */}
      <group ref={mainCannonRef} position={[0, cannonY, cannonZ]}>
        {/* 左炮管 - 垂直向下（默认圆柱轴向为Y，无需旋转） */}
        <mesh position={[-2.5, -4, 0]}>
          <cylinderGeometry args={[1.8, 2, 8, 8]} />
          <primitive object={materials.dark} attach="material" />
        </mesh>
        {/* 右炮管 */}
        <mesh position={[2.5, -4, 0]}>
          <cylinderGeometry args={[1.8, 2, 8, 8]} />
          <primitive object={materials.dark} attach="material" />
        </mesh>
        
        {/* 发光炮口（底部） */}
        <mesh position={[-2.5, -8, 0]} rotation={[Math.PI/2, 0, 0]}>
          <ringGeometry args={[1.6, 1.9, 16]} />
          <primitive object={isCharging ? materials.weaponHot : materials.mainWeapon} attach="material" />
        </mesh>
        <mesh position={[2.5, -8, 0]} rotation={[Math.PI/2, 0, 0]}>
          <ringGeometry args={[1.6, 1.9, 16]} />
          <primitive object={isCharging ? materials.weaponHot : materials.mainWeapon} attach="material" />
        </mesh>
        
        {/* 辉光 */}
        <mesh position={[-2.5, -9, 0]} rotation={[Math.PI/2, 0, 0]} scale={[1.3, 1.3, 1]}>
          <circleGeometry args={[2.2, 16]} />
          <meshBasicMaterial color={COLORS.mainWeapon} transparent opacity={0.3} />
        </mesh>
        <mesh position={[2.5, -9, 0]} rotation={[Math.PI/2, 0, 0]} scale={[1.3, 1.3, 1]}>
          <circleGeometry args={[2.2, 16]} />
          <meshBasicMaterial color={COLORS.mainWeapon} transparent opacity={0.3} />
        </mesh>
      </group>

      {/* 翼缘灯带 */}
      {[-1, 1].map(side => (
        <mesh key={`stripe-${side}`} position={[getSideX(30) * side, getSurfaceY(30) * 0.3, 30]}>
          <boxGeometry args={[0.3, 0.15, 60]} />
          <primitive object={materials.armorGrid} attach="material" />
        </mesh>
      ))}

      {/* 侧舷武器 */}
      {[-1, 1].map(side => 
        [-20, 0, 20].map((zPos, i) => {
          const sideX = getSideX(zPos);
          return (
            <group key={`w-${side}-${i}`} position={[(sideX + 1.5) * side, getSurfaceY(zPos) * 0.5, zPos]}>
              <mesh rotation={[0.15, side * -0.2, 0]}>
                <boxGeometry args={[2, 1.5, 3.5]} />
                <primitive object={materials.dark} attach="material" />
              </mesh>
              <mesh position={[0, 0, 2]} rotation={[Math.PI/2, 0, 0]}>
                <cylinderGeometry args={[0.4, 0.5, 1.8, 6]} />
                <primitive object={materials.engine} attach="material" />
              </mesh>
            </group>
          );
        })
      )}

      {/* 引擎 */}
      {[-1, 1].map(side => (
        <group key={`eng-${side}`}>
          <mesh position={[(halfW + 1.5) * side, engineY, engineZ]} rotation={[0, Math.PI/2, 0]}>
            <cylinderGeometry args={[1.5, 1.5, 6, 6]} />
            <primitive object={materials.dark} attach="material" />
          </mesh>
          <group position={[engineOutward * side, engineY, engineZ]}>
            <mesh rotation={[Math.PI/2, 0, 0]}>
              <cylinderGeometry args={[5.5, 6.5, 18, 8]} />
              <primitive object={materials.dark} attach="material" />
            </mesh>
            <mesh position={[0, 9, 0]} rotation={[Math.PI/2, 0, 0]}>
              <circleGeometry args={[5.5, 16]} />
              <meshBasicMaterial color={COLORS.engineRed} toneMapped={false} />
            </mesh>
            <mesh position={[0, 10, 0]} rotation={[Math.PI/2, 0, 0]} scale={[1.2, 1.2, 1]}>
              <ringGeometry args={[5.5, 6.5, 16]} />
              <meshBasicMaterial color={COLORS.engineRed} transparent opacity={0.5} />
            </mesh>
          </group>
        </group>
      ))}

      {/* 机库 */}
      <group position={[0, -0.75, -20]} rotation={[Math.PI, 0, 0]}>
        <mesh>
          <boxGeometry args={[18, 1.5, 14]} />
          <primitive object={materials.hangar} attach="material" />
        </mesh>
        <mesh position={[-9, 0.75, 0]}>
          <boxGeometry args={[1.5, 2.5, 14]} />
          <primitive object={materials.dark} attach="material" />
        </mesh>
        <mesh position={[9, 0.75, 0]}>
          <boxGeometry args={[1.5, 2.5, 14]} />
          <primitive object={materials.dark} attach="material" />
        </mesh>
      </group>

      {/* 舰桥 */}
      <group position={[0, bridgeCenterY, bridgeZ]}>
        <mesh position={[0, 0, 0]}>
          <boxGeometry args={[10, 5, 8]} />
          <primitive object={materials.hull} attach="material" />
        </mesh>
        {/* 缓坡过渡（0.3弧度≈17度，而非45度） */}
        <mesh position={[0, -1.8, -5]} rotation={[0.3, 0, 0]}>
          <boxGeometry args={[10, 2, 3]} />
          <primitive object={materials.hull} attach="material" />
        </mesh>
        <mesh position={[0, 4, 0]}>
          <boxGeometry args={[7, 3.5, 5]} />
          <primitive object={materials.hull} attach="material" />
        </mesh>
        <mesh position={[0, 2.25, 0]}>
          <boxGeometry args={[7.2, 0.2, 5.2]} />
          <primitive object={materials.dark} attach="material" />
        </mesh>
        <mesh position={[0, 7.25, 0]}>
          <boxGeometry args={[4.5, 3, 3.5]} />
          <primitive object={materials.hull} attach="material" />
        </mesh>
        <mesh position={[0, 5.75, 0]}>
          <boxGeometry args={[4.7, 0.2, 3.7]} />
          <primitive object={materials.dark} attach="material" />
        </mesh>
        <mesh position={[0, 10.5, 0]}>
          <sphereGeometry args={[1.8, 12, 12]} />
          <primitive object={materials.bridge} attach="material" />
        </mesh>
        <mesh position={[0, 13.5, 0]}>
          <cylinderGeometry args={[0.15, 0.15, 4, 4]} />
          <primitive object={materials.dark} attach="material" />
        </mesh>
      </group>

      {/* UI与护盾 */}
      {isCharging && (
        <Billboard position={[0, 35, 0]} follow={true}>
          <mesh scale={[chargeProgress * 20, 1.5, 1]} position={[-(1-chargeProgress)*10, 0, 0]}>
            <planeGeometry args={[20, 1.5]} />
            <meshBasicMaterial color={0xFF0000} toneMapped={false} />
          </mesh>
          <mesh scale={[20, 1.5, 1]}>
            <planeGeometry args={[20, 1.5]} />
            <meshBasicMaterial color={0x330000} wireframe />
          </mesh>
        </Billboard>
      )}
      {isInvulnerable && phase === 2 && (
        <mesh scale={[1.3, 1.3, 1.2]}>
          <boxGeometry args={[CONFIG.SIZE.width, CONFIG.SIZE.height, CONFIG.SIZE.length]} />
          <meshBasicMaterial color={0x00FF44} transparent opacity={0.1} wireframe />
        </mesh>
      )}
    </group>
  );
}