"use client"

import React from "react"
import { motion } from "motion/react"
import CafeCard, { type CafeCardProps } from "./CafeCard"

const ANIMATION_DELAY_MULTIPLIER = 0.2

interface AnimatedCafeCardProps extends CafeCardProps {
    animationDelay?: number
}

const AnimatedCafeCard = React.memo(function AnimatedCafeCard({
    cafe,
    openStatus,
    onClick,
    className,
    animationDelay = 0,
}: AnimatedCafeCardProps) {
    return (
        <motion.div
            initial={{ opacity: 0 }}
            animate={{
                opacity: 1,
                transition: {
                    duration: 0.3,
                    delay: Math.min(animationDelay * ANIMATION_DELAY_MULTIPLIER, 0.6),
                },
            }}
            exit={{ opacity: 0 }}
            layout
        >
            <CafeCard
                cafe={cafe}
                openStatus={openStatus}
                onClick={onClick}
                className={className}
            />
        </motion.div>
    )
})

export default AnimatedCafeCard
