import { createTheme, ThemeOptions } from '@mui/material/styles';
import { CSSProperties } from 'react';
import { BP_FOLD } from './components/cardGeometry';

declare module '@mui/material/styles' {
  // Unfolded foldables (Z Fold inner screen = 589px): catalog cards go two-up here, the rest of the
  // UI stays on the phone layout until `sm`.
  interface BreakpointOverrides {
    fold: true;
  }
  interface Theme {
    discord: {
      main: string;
      dark: string;
    };
    custom?: {
      cardTitle?: CSSProperties;
      cardText?: CSSProperties;
      boxShadow?: string;
      borderRadius?: string;
      cardNoiseBackground?: string;
      comments?: {
        backgroundColor?: string;
        borderRadius?: string;
        boxShadow?: string;
        color?: string;
        inputBackground?: string;
        inputBorder?: string;
        buttonBackground?: string;
        buttonHoverBackground?: string;
        replyBackground?: string;
        avatarBorder?: string;
        counterColor?: string;
      };
    };
  }

  interface Palette {
    discord: {
      main: string;
      dark: string;
    };
  }
  interface PaletteOptions {
    discord?: {
      main: string;
      dark: string;
    };
  }
  interface ThemeOptions {
    discord?: {
      main: string;
      dark: string;
    };
    custom?: {
      cardTitle?: CSSProperties;
      cardText?: CSSProperties;
      boxShadow?: string;
      borderRadius?: string;
      cardNoiseBackground?: string;
      comments?: {
        backgroundColor?: string;
        borderRadius?: string;
        boxShadow?: string;
        color?: string;
        inputBackground?: string;
        inputBorder?: string;
        buttonBackground?: string;
        buttonHoverBackground?: string;
        replyBackground?: string;
        avatarBorder?: string;
        counterColor?: string;
      };
    };
  }
}

const generateBodyNoiseFilter = () => {
  return `
    data:image/svg+xml,
    <svg xmlns='http://www.w3.org/2000/svg' width='300' height='300'>
      <filter id='noise' x='0' y='0'>
        <feTurbulence type='turbulence' baseFrequency='0.322' numOctaves='3' stitchTiles='stitch'/>
        <feBlend mode='darken'/>
      </filter>
      <rect width='100%' height='100%' filter='url(%23noise)' opacity='0.07'/>
    </svg>
  `.replace(/\n\s+/g, '');
};

const generateCardNoiseBackground = () => {
  const baseFrequency = '0.4';
  const opacity = '0.10';
  return `
    data:image/svg+xml,
    <svg xmlns='http://www.w3.org/2000/svg' width='300' height='300'>
      <filter id='noiseCard' x='0' y='0'>
        <feTurbulence
          type='turbulence'
          baseFrequency='${baseFrequency}'
          numOctaves='3'
          stitchTiles='stitch'/>
        <feBlend mode='screen'/>
      </filter>
      <rect width='100%' height='100%' fill='#222'/>
      <rect width='100%' height='100%' filter='url(%23noiseCard)' opacity='${opacity}'/>
    </svg>
  `.replace(/\n\s+/g, '');
};

const themeOptions: ThemeOptions = {
  breakpoints: { values: { xs: 0, fold: BP_FOLD, sm: 600, md: 900, lg: 1200, xl: 1536 } },
  palette: {
    mode: 'dark',
    primary: {
      main: '#fc3447',
    },
    secondary: {
      main: '#ff4081',
    },
    background: {
      default: '#151515',
      paper: '#0b0b0b',
    },
    text: {
      primary: '#dcdcdc',
      secondary: 'rgba(255, 255, 255, 0.7)',
    },
    discord: {
      main: '#5865F2',
      dark: '#4752C4',
    },
  },
  components: {
    MuiCssBaseline: {
      styleOverrides: {
        body: {
          backgroundColor: '#101010',
          // The darkening shade used to be a fixed full-screen body::after layer, composited
          // over the page every scroll frame (measurable lag on Firefox mobile). As a gradient
          // layer of the background it looks the same and costs nothing.
          backgroundImage: `linear-gradient(rgba(5, 5, 5, 0.25), rgba(5, 5, 5, 0.25)), url("${generateBodyNoiseFilter()}")`,
          backgroundRepeat: 'repeat',
          backgroundSize: 'auto, 300px 300px',
          backgroundPosition: '0 0',
          position: 'relative',
        },
      },
    },
    // Component style overrides restored from v1.8 (v1.9 removed them by accident).
    MuiTextField: {
      styleOverrides: {
        root: {
          '& .MuiOutlinedInput-root': {
            '& fieldset': {
              borderColor: 'rgba(255, 255, 255, 0.23)',
            },
            '&:hover fieldset': {
              borderColor: '#fc3447',
            },
            '&.Mui-focused fieldset': {
              borderColor: '#fc3447',
            },
          },
        },
      },
    },
    MuiAppBar: {
      styleOverrides: {
        root: {
          minHeight: '48px',  // default height was 48px in v1.8
        },
      },
    },
    MuiToolbar: {
      styleOverrides: {
        root: {
          minHeight: '48px !important',
          '@media (min-width: 600px)': {
            minHeight: '48px !important',
          },
        },
      },
    },
    MuiCardContent: {
      styleOverrides: {
        root: {
          '&:last-child': {
            paddingBottom: 16,
          },
        },
      },
    },
    MuiCard: {
      styleOverrides: {
        root: {
          backgroundColor: '#1e1e1e',
          borderRadius: '8px',
        },
      },
    },
    MuiChip: {
      styleOverrides: {
        root: {
          borderRadius: '4px',
          backgroundColor: 'rgba(255, 255, 255, 0.1)',
          color: '#ffffff',
          '&:hover': {
            backgroundColor: 'rgba(255, 255, 255, 0.2)',
          },
          '&.MuiChip-colorPrimary': {
            backgroundColor: 'rgba(255, 255, 255, 0.1)',
            color: '#fc3447',
            '&:hover': {
              backgroundColor: 'rgba(255, 255, 255, 0.2)',
            },
          },
          '&.Mui-disabled': {
            opacity: 0.5,
            color: 'rgba(255, 255, 255, 0.5)',
          },
        },
      },
      variants: [
        {
          // @ts-expect-error variant
          props: { variant: 'selected' },
          style: {
            backgroundColor: 'rgba(255, 255, 255, 0.1)',
            color: '#fc3447',
            '&:hover': {
              backgroundColor: 'rgba(255, 255, 255, 0.2)',
            },
          },
        },
        {
          // @ts-expect-error variant
          props: { variant: 'inactive' },
          style: {
            backgroundColor: 'rgba(255, 255, 255, 0.05)',
            color: 'rgba(255, 255, 255, 0.5)',
            '&:hover': {
              backgroundColor: 'rgba(255, 255, 255, 0.1)',
            },
          },
        },
      ],
    },
  },
  custom: {
    cardTitle: {
      color: '#fc3447',
      textShadow: '2px 2px 4px rgba(0,0,0,0.8)',
    },
    cardText: {
      color: 'rgba(255,255,255,0.9)',
      textShadow: '1px 1px 2px rgba(0,0,0,0.8)',
    },
    boxShadow: '0 3px 5px 2px rgba(0, 0, 0, .3)',
    borderRadius: '3px',
    cardNoiseBackground: `url("${generateCardNoiseBackground()}")`,
    comments: {
      backgroundColor: '#121212',
      borderRadius: '8px',
      boxShadow: '0 2px 4px rgba(0, 0, 0, 0.2)',
      color: '#e0e0e0',
      inputBackground: '#1e1e1e',
      inputBorder: '1px solid #3c3c3c',
      buttonBackground: '#ff4081',
      buttonHoverBackground: '#f50057',
      replyBackground: '#1a1a1a',
      avatarBorder: '2px solid #fc3447',
      counterColor: '#a0a0a0',
    },
  },
};

const theme = createTheme(themeOptions);

export default theme;