import sys
import os
import unittest

# Ensure backend directory is in python path
backend_dir = os.path.dirname(os.path.abspath(__file__))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

from test_app import TestsyncInternal, TestTaskOwnershipAllocation, TestFlexiblePowerTree

def main():
    loader = unittest.TestLoader()
    suite = unittest.TestSuite()
    suite.addTests(loader.loadTestsFromTestCase(TestsyncInternal))
    suite.addTests(loader.loadTestsFromTestCase(TestTaskOwnershipAllocation))
    suite.addTests(loader.loadTestsFromTestCase(TestFlexiblePowerTree))
    runner = unittest.TextTestRunner(verbosity=2)
    result = runner.run(suite)
    
    print("\n=======================================================")
    print(f"Total Tests Run: {result.testsRun}")
    print(f"Errors: {len(result.errors)}")
    print(f"Failures: {len(result.failures)}")
    print(f"Success: {result.wasSuccessful()}")
    print("=======================================================\n")
    
    if not result.wasSuccessful():
        sys.exit(1)

if __name__ == "__main__":
    main()
