import { motion } from "motion/react";

interface HealthRingProps {
  score: number;
  label: string;
  onClick?: () => void;
}

export function HealthRing({ score, label, onClick }: HealthRingProps) {
  const radius = 14;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - (score / 100) * circumference;

  let color = "text-emerald-500";
  if (score < 60) color = "text-rose-500";
  else if (score < 90) color = "text-amber-500";

  return (
    <div 
      onClick={onClick}
      className="flex items-center gap-2 bg-[#1e1e1e] px-2.5 py-1 rounded-full border border-[#2d2d2d] cursor-pointer hover:bg-[#2a2a2a] transition-colors"
    >
      <div className="relative flex items-center justify-center w-8 h-8">
        <svg className="w-8 h-8 transform -rotate-90">
          <circle
            className="text-[#333]"
            strokeWidth="3"
            stroke="currentColor"
            fill="transparent"
            r={radius}
            cx="16"
            cy="16"
          />
          <motion.circle
            className={color}
            strokeWidth="3"
            strokeDasharray={circumference}
            strokeDashoffset={strokeDashoffset}
            strokeLinecap="round"
            stroke="currentColor"
            fill="transparent"
            r={radius}
            cx="16"
            cy="16"
            initial={{ strokeDashoffset: circumference }}
            animate={{ strokeDashoffset }}
            transition={{ duration: 1, ease: "easeOut" }}
          />
        </svg>
        <span className="absolute text-[10px] font-bold text-neutral-100">
          {score}
        </span>
      </div>
      <span className="text-[13px] font-medium text-neutral-300 pr-1">{label}</span>
    </div>
  );
}
